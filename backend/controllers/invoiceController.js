const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const SaleProposal = require('../models/SaleProposal');
const Item = require('../models/Item');
const Buyer = require('../models/Buyer');
const Customer = require('../models/Customer');
const Payment = require('../models/Payment');
const AgentCommission = require('../models/AgentCommission');
const Settlement = require('../models/Settlement');
const Dispatch = require('../models/Dispatch');
const StockAllocation = require('../models/StockAllocation');
const Expense = require('../models/Expense');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { assertNoDependents } = require('../utils/dependencyGuard');
const { generateYearlyId } = require('../utils/idGenerator');
const { generateInvoicePdf } = require('../services/pdfService');
const { events } = require('../services/notificationService');
const { calculateCommission } = require('./agentCommissionController');
const { buildProposalFields, itemStatusIsProposalDriven } = require('./saleProposalController');
const { commitFifoAllocation, reverseFifoAllocation } = require('../services/stockAllocationService');
const { INVOICE_PDF_FORMATS } = require('../config/constants');

// Every distinct SaleProposal an Invoice is linked to - the singular
// legacy `saleProposal` field, the plural `saleProposals` array (Multi-
// Owner Combined Invoice), AND each line's own `lineItems[].saleProposal`
// tag. The three stay in sync for every invoice this codebase currently
// creates, but this helper unions all three rather than trusting that
// invariant, since it backs an irreversible-delete safety check
// (deleteInvoice/deleteProposal's dependency audit) where a false
// negative would let a live dependency go undetected. Deliberately
// duplicated rather than imported from combinedDispatchController's/
// paymentAllocationController's/multiOwnerReportController's own narrower
// versions (which don't need the lineItems union) - same "never risk
// another phase's file" rule this whole codebase already follows.
function invoiceProposalIds(invoice) {
  const ids = new Set();
  if (invoice.saleProposal) ids.add(String(invoice.saleProposal));
  for (const id of invoice.saleProposals || []) ids.add(String(id));
  for (const li of invoice.lineItems || []) {
    if (li.saleProposal) ids.add(String(li.saleProposal));
  }
  return [...ids];
}

function buildLineItem({ description, sku, quantity = 1, unitPrice, discount = 0, gstPercent = 0 }) {
  const taxableAmount = Math.max(unitPrice * quantity - discount, 0);
  const gstAmount = Math.round(((taxableAmount * gstPercent) / 100) * 100) / 100;
  const lineTotal = Math.round((taxableAmount + gstAmount) * 100) / 100;
  return { description, sku, quantity, unitPrice, discount, gstPercent, taxableAmount, gstAmount, lineTotal };
}

function buildSellerSnapshot(settings) {
  return {
    name: settings.companyName,
    address: settings.companyAddress,
    gstin: settings.companyGstin,
    phone: settings.companyPhone,
    email: settings.companyEmail,
  };
}

// Phase G: Invoice Branding - everything beyond the seller snapshot above,
// captured once at creation time and never recomputed (see the comment on
// Invoice.companySnapshot). Takes the already-fetched `settings` document
// rather than re-querying, so a single invoice creation reads Settings
// exactly once.
function buildCompanySnapshot(settings) {
  return {
    pan: settings.companyPan,
    logoUrl: settings.companyLogoUrl,
    bankDetails: {
      accountName: settings.bankDetails?.accountName,
      accountNumber: settings.bankDetails?.accountNumber,
      ifsc: settings.bankDetails?.ifsc,
      bankName: settings.bankDetails?.bankName,
      branch: settings.bankDetails?.branch,
    },
    upiQrUrl: settings.upiQrUrl,
    authorizedSignatureUrl: settings.authorizedSignatureUrl,
    footerText: settings.invoiceFooterText,
  };
}

const listInvoices = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.type) filter.type = req.query.type;
  // Lets the Invoice List filter to Void/Cancelled (or plain Active) -
  // listInvoices already returns every status by default, so this is purely
  // additive for the new filter dropdown; no existing caller passes it.
  if (req.query.status) filter.status = req.query.status;
  if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
  if (req.query.buyer) filter.buyer = req.query.buyer;
  if (req.query.item) filter.item = req.query.item;
  const invoices = await Invoice.find(filter)
    .populate('item', 'itemId name')
    .populate('buyer', 'buyerId name businessName')
    .populate('salesAgent', 'name')
    .sort({ invoiceDate: -1 });
  res.json({ success: true, data: invoices });
});

const getInvoice = asyncHandler(async (req, res) => {
  // salesAgent populated here only - never on downloadPdf below, per the
  // requirement that this stays internal tracking data, never rendered on
  // the printed invoice.
  // voidedBy/cancelledBy populated here only - the Invoice Details page's
  // cancellation-details panel shows who voided/cancelled it; never needed
  // on the printed PDF (downloadPdf below), same reasoning as salesAgent.
  const invoice = await Invoice.findById(req.params.id)
    .populate('item')
    .populate('buyer')
    .populate('salesAgent', 'name')
    .populate('voidedBy', 'name')
    .populate('cancelledBy', 'name');
  if (!invoice) throw ApiError.notFound('Invoice not found');
  res.json({ success: true, data: invoice });
});

// Creates the tax invoice from an APPROVED sale proposal. This is the only
// path that converts a proposal into a binding sale - blocked entirely
// until owner approval is on record, and idempotent: reopening/re-requesting
// for the same proposal returns the existing invoice instead of duplicating it.
//
// Bug fix (Final Review Phase 2-A, "re-invoicing after permanent delete"):
// this entire function is now wrapped in a transaction (it previously had
// none at all). Two reasons, both load-bearing, not just hygiene:
//   1. Determining whether a fresh FIFO allocation is needed (see below)
//      and then creating it must be atomic with everything else, exactly
//      like createDirectInvoice/createCombinedInvoice already do.
//   2. Running the whole thing as one transaction against the SAME
//      SaleProposal document (proposal.save() always touches it, even to
//      write the same 'Converted' value) gives concurrent duplicate
//      requests for the same proposal the identical protection
//      deleteInvoice already relies on (and the Promise.all test already
//      proves): MongoDB detects the write conflict, session.withTransaction
//      retries automatically, and the retry's existingActive re-check finds
//      the Invoice the other request just committed - so at most one
//      Invoice and one StockAllocation batch can ever be created here.
const createInvoiceFromProposal = asyncHandler(async (req, res) => {
  const session = await mongoose.startSession();
  let invoice;
  let proposal;
  let item;
  let buyer;
  let invoiceNumber;
  let alreadyExists = false;
  try {
    await session.withTransaction(async () => {
      proposal = await SaleProposal.findById(req.body.saleProposal).session(session);
      if (!proposal) throw ApiError.badRequest('Invalid sale proposal');

      // Phase 12a.3: scoped to status 'Active' so a Void invoice (Phase 12a)
      // never permanently blocks a replacement - but an existing Active one
      // still short-circuits here exactly as before, which is also what keeps
      // a second Active invoice from ever being created for the same proposal
      // under normal (sequential/retried) requests. Never matches a Void or
      // permanently-deleted invoice, so either is simply left behind (Void:
      // the document stays; permanently deleted: it no longer exists at all).
      const existingActive = await Invoice.findOne({ saleProposal: proposal._id, type: 'Invoice', status: 'Active' }).session(session);
      if (existingActive) {
        invoice = existingActive;
        alreadyExists = true;
        return;
      }

      // 'Converted' is accepted here in addition to 'Approved' - the only way
      // to reach 'Converted' with no Active invoice (just confirmed above) is
      // that a prior invoice for this exact proposal was voided or
      // permanently deleted; the owner approval that produced 'Converted' in
      // the first place is still valid, so this is not a bypass of the
      // approval gate. This never writes to proposal.status outside this
      // transaction - Phase 12a.1's confirmed decision (the proposal stays
      // 'Converted', never auto-reopened) is preserved exactly as-is.
      if (proposal.status !== 'Approved' && proposal.status !== 'Converted') {
        throw ApiError.forbidden(
          `This sale proposal has not been approved by the owner (current status: '${proposal.status}'). An invoice cannot be generated until it is approved.`
        );
      }

      item = await Item.findById(proposal.item).session(session);
      if (!item) throw ApiError.badRequest('Invalid item');
      buyer = await Buyer.findById(proposal.buyer).session(session);
      if (!buyer) throw ApiError.badRequest('Invalid buyer');

      // Phase INV-C: proposal.quantity defaults to 1 for every proposal that
      // predates this phase, or that was never a Batch-tracked sale - so this
      // is numerically identical to the hardcoded `quantity: 1` this line used
      // before. proposedPrice is already a per-unit price (see
      // SaleProposal.js), matching this line's existing unitPrice/quantity
      // multiplication exactly - no change to buildLineItem itself was needed.
      const quantity = proposal.quantity || 1;
      const lineItem = buildLineItem({
        description: `${item.name} (${item.category})`,
        sku: item.sku,
        quantity,
        unitPrice: proposal.proposedPrice,
        discount: proposal.discountAmount,
        gstPercent: proposal.gstPercent,
      });

      const settings = await Settings.getSettings();
      invoiceNumber = await generateYearlyId(settings.invoicePrefix, 'invoice');

      // Phase F: internal-tracking-only snapshot of the sold item's owner
      // Customer's CURRENT linked Sales Agent, taken once, right now, and
      // never recomputed later - a later change to the Customer's agent must
      // never alter this already-issued invoice. Deliberately separate from,
      // and never used to derive, AgentCommission.agent (still driven
      // exclusively by Item.salesAgent - see agentCommissionController).
      const ownerCustomer = await Customer.findById(item.owner).session(session).select('salesAgent');
      const invoiceSalesAgent = (ownerCustomer && ownerCustomer.salesAgent) || null;

      const createdInvoice = await Invoice.create(
        [
          {
            invoiceNumber,
            type: 'Invoice',
            saleProposal: proposal._id,
            item: item._id,
            quantity,
            buyer: buyer._id,
            salesAgent: invoiceSalesAgent,
            seller: buildSellerSnapshot(settings),
            companySnapshot: buildCompanySnapshot(settings),
            buyerSnapshot: { name: buyer.businessName || buyer.name, address: buyer.address, gstin: buyer.gstin, phone: buyer.phone, email: buyer.email },
            invoiceDate: new Date(),
            dueDate: req.body.dueDate,
            lineItems: [lineItem],
            subtotal: lineItem.unitPrice * lineItem.quantity,
            discountTotal: lineItem.discount,
            taxableAmount: lineItem.taxableAmount,
            gstAmount: lineItem.gstAmount,
            grandTotal: lineItem.lineTotal,
            // termsAndConditions: an explicit per-invoice value always wins; with
            // none supplied, falls back to the Admin-managed default (Phase G),
            // not a hardcoded string - reuses this existing field rather than
            // adding a duplicate one.
            termsAndConditions: req.body.termsAndConditions || settings.invoiceTermsAndConditions || undefined,
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      invoice = createdInvoice[0];

      proposal.status = 'Converted';
      await proposal.save({ session });

      // Owner Space Rent Management, Phase 1a: every Final Invoice means the
      // sold item's space may no longer be occupied by this owner - flags a
      // pending manual Space Update (never auto-zeroes or estimates the new
      // total; see ownerRentController).
      await Customer.findByIdAndUpdate(
        item.owner,
        {
          spaceUpdatePending: true,
          spaceUpdatePendingSince: new Date(),
          spaceUpdatePendingReason: `Final invoice ${invoice.invoiceNumber} generated for item ${item.itemId} - confirm the Owner's new Total Occupied Space`,
        },
        { session }
      );

      // Phase INV-C (original behaviour, unchanged for the normal case): the
      // stock was already allocated at proposal time (see
      // stockAllocationService) - invoicing normally never allocates or
      // decrements anything a second time, it only attaches this invoice as
      // the reference point for those exact, already-existing allocation
      // records (so voidInvoice can later look them up to build its warning
      // - see voidInvoice's own INV-C addition). A no-op for a Serialized-item
      // proposal, which never had any allocation to attach to.
      //
      // Bug fix (Final Review Phase 2-A): a Batch-tracked proposal can reach
      // this point with NO 'Active' StockAllocation left to attach to - not
      // only because it was never allocated, but because its previous
      // invoice was PERMANENTLY DELETED (deleteInvoice's reverseFifoAllocation
      // flips those rows to 'Reversed' and unsets `invoice`, correctly
      // returning the stock to the shared pool). The old code here only ever
      // re-attached an existing 'Active' row and never checked for this case,
      // so re-invoicing after a permanent delete produced a brand-new Invoice
      // with zero stock tracking at all, while the same units were already
      // free to be sold again elsewhere - a genuine overselling risk.
      // Distinguishing signal: a Void never reverses the allocation (it
      // stays 'Active' forever), so "an 'Active' row already exists" is
      // exactly the Void-reattach case, unchanged. "No 'Active' row" for a
      // Batch item (whether never allocated, or reversed by a permanent
      // delete) safely re-runs commitFifoAllocation, which re-reads the item
      // fresh inside this same transaction and throws (rolling back
      // everything, including this new Invoice) if current stock is
      // actually insufficient - no invoice is ever created without a real,
      // validated stock commitment behind it.
      if (item.trackingType === 'Batch') {
        const hasActiveAllocation = await StockAllocation.exists({ saleProposal: proposal._id, status: 'Active' }).session(session);
        if (hasActiveAllocation) {
          await StockAllocation.updateMany({ saleProposal: proposal._id, status: 'Active' }, { invoice: invoice._id }, { session });
        } else {
          await commitFifoAllocation({ session, itemId: item._id, quantity, saleProposalId: proposal._id, invoiceId: invoice._id, actingUser: req.user });
        }
      }

      if (item.status === 'Approved') {
        const from = item.status;
        item.status = 'Sold';
        item.statusHistory.push({ from, to: 'Sold', changedBy: req.user._id, changedByName: req.user.name, remarks: `Invoice ${invoiceNumber} generated` });
        await item.save({ session });
      }

      await recordAudit({ entityType: 'Invoice', entityId: invoice._id, action: 'CREATE', user: req.user, toValue: { invoiceNumber, grandTotal: invoice.grandTotal }, session });
    });
  } finally {
    await session.endSession();
  }

  if (alreadyExists) {
    return res.status(200).json({ success: true, data: invoice, message: 'Invoice already exists for this proposal' });
  }

  events.invoiceGenerated(invoice, buyer).catch(() => {});

  // calculateCommission reads proposal.item expecting the full Item
  // document (the way the old `.populate('item')` on this function's
  // fetch always provided it) - restored here in-memory, since the
  // transaction above fetched `proposal` and `item` as two separate,
  // unpopulated reads instead.
  proposal.item = item;

  // Agent commission, if the sold item has one assigned - never required,
  // never allowed to fail the invoice itself. calculateCommission is a
  // no-op (returns null) when there is no Sales Agent on this item, which
  // is the normal case for the vast majority of sales.
  try {
    await calculateCommission(proposal, invoice, req.user);
  } catch (err) {
    console.error(`Agent commission calculation failed for invoice ${invoiceNumber}:`, err.message);
  }

  res.status(201).json({ success: true, data: invoice });
});

// Direct Sales phase: Select Item -> Select Buyer -> Enter Sale Details ->
// Create Final Invoice, with no customer-facing Quotation, no Sale
// Proposal creation screen and no mandatory Approval step. Internally
// still creates a real SaleProposal, with status set straight to
// 'Converted' (never Draft/Submitted/Approval Pending/Approved) - this is
// a bookkeeping anchor only, never shown to the user as a proposal to
// review. Doing it this way means createDispatch/createSettlement/
// calculateCommission/voidInvoice's existing warnings - every one of
// which is keyed by SaleProposal, not Invoice - keep working completely
// unchanged for a direct sale, with zero modifications to any of those
// files. A direct sale is distinguishable from a reviewed one afterward
// by having no Approval document at all.
//
// One transaction covers proposal creation, FIFO allocation (Batch items
// only) and invoice creation together - any failure anywhere rolls back
// the whole thing automatically (session.withTransaction), so there is
// never a partially-created proposal/invoice or a stock allocation left
// behind. Commission calculation happens after commit, in its own
// try/catch, exactly like createInvoiceFromProposal above - never
// allowed to fail the invoice itself.
const createDirectInvoice = asyncHandler(async (req, res) => {
  // Idempotent retry guard - same pattern as createProposal's own
  // idempotencyKey lookup, scoped to the requesting user.
  if (req.body.idempotencyKey) {
    const existingProposal = await SaleProposal.findOne({ idempotencyKey: req.body.idempotencyKey, createdBy: req.user._id, status: 'Converted' });
    if (existingProposal) {
      const existingInvoice = await Invoice.findOne({ saleProposal: existingProposal._id, type: 'Invoice', status: 'Active' });
      if (existingInvoice) {
        return res.status(200).json({ success: true, data: existingInvoice, message: 'Invoice already exists for this request' });
      }
    }
  }

  const quantity = Number(req.body.quantity) || 1;
  const session = await mongoose.startSession();
  let invoice;
  let proposal;
  let item;
  let buyer;
  let invoiceNumber;
  try {
    await session.withTransaction(async () => {
      // Never trust client-supplied stock status, batch IDs, batch costs,
      // remaining quantity or archive state - every one of these is
      // re-read fresh from the database inside this transaction.
      item = await Item.findById(req.body.item).session(session);
      if (!item) throw ApiError.badRequest('Invalid item');
      if (item.isArchived) throw ApiError.badRequest('This item is archived and cannot be sold.');
      if (item.status !== 'Available for Sale') {
        throw ApiError.conflict(`Item must be 'Available for Sale' to sell it directly (current status: '${item.status}')`);
      }

      buyer = await Buyer.findById(req.body.buyer).session(session);
      if (!buyer) throw ApiError.badRequest('Invalid buyer');
      if (buyer.isArchived) throw ApiError.badRequest('This buyer is archived and cannot be used for a new sale.');

      // Re-validates quantity (Batch-only for >1), whole-rupee amounts and
      // builds the exact same cost/margin snapshot the proposal-based path
      // already produces - never duplicated, never re-derived differently.
      const fields = await buildProposalFields(item, req.body);

      const proposalNumber = await generateYearlyId('SP-', 'saleProposal');
      const createdProposal = await SaleProposal.create(
        [
          {
            proposalNumber,
            item: item._id,
            buyer: buyer._id,
            ...fields,
            idempotencyKey: req.body.idempotencyKey || undefined,
            status: 'Converted',
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      proposal = createdProposal[0];

      const settings = await Settings.getSettings();
      invoiceNumber = await generateYearlyId(settings.invoicePrefix, 'invoice');
      const lineItem = buildLineItem({
        description: `${item.name} (${item.category})`,
        sku: item.sku,
        quantity,
        unitPrice: fields.proposedPrice,
        discount: fields.discountAmount,
        gstPercent: fields.gstPercent,
      });

      const ownerCustomer = await Customer.findById(item.owner).session(session).select('salesAgent');
      const invoiceSalesAgent = (ownerCustomer && ownerCustomer.salesAgent) || null;

      const createdInvoice = await Invoice.create(
        [
          {
            invoiceNumber,
            type: 'Invoice',
            saleProposal: proposal._id,
            item: item._id,
            quantity,
            buyer: buyer._id,
            salesAgent: invoiceSalesAgent,
            seller: buildSellerSnapshot(settings),
            companySnapshot: buildCompanySnapshot(settings),
            buyerSnapshot: { name: buyer.businessName || buyer.name, address: buyer.address, gstin: buyer.gstin, phone: buyer.phone, email: buyer.email },
            invoiceDate: new Date(),
            dueDate: req.body.dueDate,
            lineItems: [lineItem],
            subtotal: lineItem.unitPrice * lineItem.quantity,
            discountTotal: lineItem.discount,
            taxableAmount: lineItem.taxableAmount,
            gstAmount: lineItem.gstAmount,
            grandTotal: lineItem.lineTotal,
            termsAndConditions: req.body.termsAndConditions || settings.invoiceTermsAndConditions || undefined,
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      invoice = createdInvoice[0];

      // FIFO allocation - Batch items only, exactly as the proposal-based
      // path already does. commitFifoAllocation re-reads the item fresh
      // inside this same session, never trusts anything the client sent,
      // and throws (rolling back this whole transaction) if the fresh
      // stock turns out to be insufficient - no overselling is possible.
      if (item.trackingType === 'Batch') {
        await commitFifoAllocation({ session, itemId: item._id, quantity, saleProposalId: proposal._id, invoiceId: invoice._id, actingUser: req.user });
      }

      // No approval step exists for a direct sale, so a Serialized item
      // moves straight to its terminal 'Sold' state - the same direct
      // field assignment createInvoiceFromProposal already uses (not the
      // changeStatus transition-validator), just with no intermediate
      // Sale Proposed/Approval Pending/Approved stop. A Batch item's
      // status is never touched either way (itemStatusIsProposalDriven).
      if (itemStatusIsProposalDriven(item)) {
        const from = item.status;
        item.status = 'Sold';
        item.statusHistory.push({ from, to: 'Sold', changedBy: req.user._id, changedByName: req.user.name, remarks: `Direct sale - Invoice ${invoiceNumber} generated` });
        await item.save({ session });
      }

      await recordAudit({ entityType: 'SaleProposal', entityId: proposal._id, action: 'CREATE', user: req.user, toValue: { proposalNumber, direct: true }, session });
      await recordAudit({ entityType: 'Invoice', entityId: invoice._id, action: 'CREATE', user: req.user, toValue: { invoiceNumber, grandTotal: invoice.grandTotal, direct: true }, session });

      // Owner Space Rent Management, Phase 1a: same pending-space flag as
      // createInvoiceFromProposal above, but written inside this
      // function's own existing transaction (unlike that one, this
      // function already has a session) - never auto-zeroes or estimates
      // the new space; see ownerRentController.
      await Customer.findByIdAndUpdate(
        item.owner,
        {
          spaceUpdatePending: true,
          spaceUpdatePendingSince: new Date(),
          spaceUpdatePendingReason: `Final invoice ${invoiceNumber} generated for item ${item.itemId} - confirm the Owner's new Total Occupied Space`,
        },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  // Deliberately does NOT fire events.saleProposalCreated - that
  // notification tells the owner "awaiting your review", which would be
  // misleading for a sale that was never submitted for approval. Only the
  // real end-state (an invoice now exists) is announced.
  events.invoiceGenerated(invoice, buyer).catch(() => {});

  try {
    await calculateCommission(proposal, invoice, req.user);
  } catch (err) {
    console.error(`Agent commission calculation failed for invoice ${invoiceNumber}:`, err.message);
  }

  res.status(201).json({ success: true, data: invoice });
});

// Phase 2 (Multi-Owner Combined Invoice): one Buyer, one Combined Invoice,
// one Invoice Number, spanning Items from multiple Owners. Reuses every
// existing single-item validation/calculation primitive this file and
// saleProposalController already rely on (buildProposalFields,
// buildLineItem, commitFifoAllocation, itemStatusIsProposalDriven) - none
// of those functions are modified, and none of the three EXISTING
// invoice-creation paths above are touched by this one at all.
//
// Per the approved Phase 1B design (Decision 4/1.2): Items are grouped by
// their CURRENT owner (re-read fresh inside this transaction, never
// trusted from the client) into exactly one multi-item SaleProposal per
// distinct Owner - not one proposal per Item. HR Mart remains the sole
// seller on the one Invoice document (buildSellerSnapshot(settings),
// identical to every other invoice-creation path - Owner identity never
// enters that snapshot). Owner/Item/HSN are snapshotted onto each
// Invoice line (models/Invoice.js's lineItemSchema, Phase 1) - this
// function is the first thing that actually populates them.
//
// Everything - every SaleProposal, the one Invoice, every FIFO stock
// commitment, every Item status change - happens inside ONE transaction.
// Any failure on any single line (invalid item, wrong status, owner
// mismatch, insufficient stock) rolls back the entire Combined Invoice,
// including every other owner's already-processed lines in this same
// request - no partial multi-owner sale can ever be left behind.
const createCombinedInvoice = asyncHandler(async (req, res) => {
  const buyerId = req.body.buyer;
  const lineRequests = req.body.items;
  if (!Array.isArray(lineRequests) || lineRequests.length === 0) {
    throw ApiError.badRequest('At least one item is required for a Combined Invoice.');
  }
  const itemIdStrings = lineRequests.map((l) => String(l.item));
  if (new Set(itemIdStrings).size !== itemIdStrings.length) {
    throw ApiError.badRequest('The same item cannot appear twice in one Combined Invoice.');
  }

  const session = await mongoose.startSession();
  let invoice;
  let buyer;
  let saleProposals = [];
  try {
    await session.withTransaction(async () => {
      buyer = await Buyer.findById(buyerId).session(session);
      if (!buyer) throw ApiError.badRequest('Invalid buyer');
      if (buyer.isArchived) throw ApiError.badRequest('This buyer is archived and cannot be used for a new sale.');

      // Pass 1: every item is re-read fresh and independently validated -
      // never trusting anything client-supplied (status, ownership,
      // quantity rules) - exactly the same per-item checks
      // createDirectInvoice already applies to its one item, just run
      // once per line here. buildProposalFields also validates the
      // Batch-only quantity>1 rule and whole-rupee amounts, and computes
      // this line's own independent cost/margin snapshot.
      const lines = [];
      for (const lineReq of lineRequests) {
        const item = await Item.findById(lineReq.item).session(session);
        if (!item) throw ApiError.badRequest(`Invalid item: ${lineReq.item}`);
        if (item.isArchived) throw ApiError.badRequest(`Item ${item.itemId} is archived and cannot be sold.`);
        if (item.status !== 'Available for Sale') {
          throw ApiError.conflict(`Item ${item.itemId} must be 'Available for Sale' to sell it (current status: '${item.status}')`);
        }
        // Ownership consistency check: if the request claims an owner for
        // this line (e.g. a UI that fetched the item earlier and is now
        // submitting it), it must still match the item's actual CURRENT
        // owner re-read just now - catches a stale frontend/race
        // condition. The owner actually used below is always this fresh
        // `item.owner`, never the client-supplied value.
        if (lineReq.owner && String(lineReq.owner) !== String(item.owner)) {
          throw ApiError.conflict(`Item ${item.itemId} is no longer owned by the expected Owner - refresh and try again.`);
        }
        const fields = await buildProposalFields(item, lineReq);
        lines.push({ item, fields });
      }

      // Pass 2: group by each item's current owner - exactly one
      // SaleProposal per distinct owner, covering that owner's full set
      // of items in this sale (Decision 4/1.2).
      const linesByOwner = new Map(); // ownerId string -> [{item, fields}]
      for (const line of lines) {
        const ownerId = String(line.item.owner);
        if (!linesByOwner.has(ownerId)) linesByOwner.set(ownerId, []);
        linesByOwner.get(ownerId).push(line);
      }

      const settings = await Settings.getSettings();
      const invoiceNumber = await generateYearlyId(settings.invoicePrefix, 'invoice');

      const invoiceLineItems = [];
      const ownerProposalIds = new Map(); // ownerId string -> SaleProposal _id
      const createdProposals = []; // full documents, needed after commit for per-proposal commission calculation
      let subtotal = 0;
      let discountTotal = 0;
      let taxableAmount = 0;
      let gstAmount = 0;
      let grandTotal = 0;

      for (const [ownerId, ownerLines] of linesByOwner) {
        const proposalNumber = await generateYearlyId('SP-', 'saleProposal');
        const [createdProposal] = await SaleProposal.create(
          [
            {
              proposalNumber,
              owner: ownerId,
              buyer: buyer._id,
              items: ownerLines.map(({ item, fields }) => ({
                item: item._id,
                quantity: fields.quantity,
                proposedPrice: fields.proposedPrice,
                discountAmount: fields.discountAmount,
                gstPercent: fields.gstPercent,
                hsnCode: item.hsnCode,
                costSnapshot: fields.costSnapshot,
              })),
              status: 'Converted',
              createdBy: req.user._id,
            },
          ],
          { session }
        );
        ownerProposalIds.set(ownerId, createdProposal._id);
        createdProposals.push(createdProposal);

        for (const { item, fields } of ownerLines) {
          const lineItem = buildLineItem({
            description: `${item.name} (${item.category})`,
            sku: item.sku,
            quantity: fields.quantity,
            unitPrice: fields.proposedPrice,
            discount: fields.discountAmount,
            gstPercent: fields.gstPercent,
          });
          invoiceLineItems.push({ ...lineItem, item: item._id, owner: ownerId, saleProposal: createdProposal._id, hsnCode: item.hsnCode });
          subtotal += lineItem.unitPrice * lineItem.quantity;
          discountTotal += lineItem.discount;
          taxableAmount += lineItem.taxableAmount;
          gstAmount += lineItem.gstAmount;
          grandTotal += lineItem.lineTotal;
        }

        await recordAudit({ entityType: 'SaleProposal', entityId: createdProposal._id, action: 'CREATE', user: req.user, toValue: { proposalNumber, owner: ownerId, combined: true, itemCount: ownerLines.length }, session });
      }

      // HR Mart is the only seller on this one document - identical to
      // every other invoice-creation path above, never derived from any
      // Owner. Owner identity is confined to `lineItems[].owner`
      // (internal-only) and is never part of `seller`/`buyerSnapshot`.
      const [createdInvoice] = await Invoice.create(
        [
          {
            invoiceNumber,
            type: 'Invoice',
            saleProposals: [...ownerProposalIds.values()],
            buyer: buyer._id,
            seller: buildSellerSnapshot(settings),
            companySnapshot: buildCompanySnapshot(settings),
            buyerSnapshot: { name: buyer.businessName || buyer.name, address: buyer.address, gstin: buyer.gstin, phone: buyer.phone, email: buyer.email },
            invoiceDate: new Date(),
            dueDate: req.body.dueDate,
            lineItems: invoiceLineItems,
            subtotal: Math.round(subtotal * 100) / 100,
            discountTotal: Math.round(discountTotal * 100) / 100,
            taxableAmount: Math.round(taxableAmount * 100) / 100,
            gstAmount: Math.round(gstAmount * 100) / 100,
            grandTotal: Math.round(grandTotal * 100) / 100,
            termsAndConditions: req.body.termsAndConditions || settings.invoiceTermsAndConditions || undefined,
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      invoice = createdInvoice;
      saleProposals = createdProposals;

      await recordAudit({ entityType: 'Invoice', entityId: invoice._id, action: 'CREATE', user: req.user, toValue: { invoiceNumber, grandTotal: invoice.grandTotal, combined: true, ownerCount: linesByOwner.size, lineCount: invoiceLineItems.length }, session });

      // Pass 3: FIFO allocation (Batch items only) + item status flip, now
      // that real proposal/invoice ids exist - exactly the same two steps
      // createDirectInvoice performs for its one item, run once per line
      // here. commitFifoAllocation re-reads each item fresh inside this
      // same session and throws - rolling back EVERYTHING above,
      // including every other owner's lines - the instant any one item's
      // stock turns out to be insufficient. No overselling is possible for
      // any item in the group, and no partial multi-owner sale survives a
      // single line's failure.
      for (const [ownerId, ownerLines] of linesByOwner) {
        const proposalId = ownerProposalIds.get(ownerId);
        for (const { item, fields } of ownerLines) {
          if (item.trackingType === 'Batch') {
            await commitFifoAllocation({ session, itemId: item._id, quantity: fields.quantity, saleProposalId: proposalId, invoiceId: invoice._id, actingUser: req.user });
          }
          if (itemStatusIsProposalDriven(item)) {
            const from = item.status;
            item.status = 'Sold';
            item.statusHistory.push({ from, to: 'Sold', changedBy: req.user._id, changedByName: req.user.name, remarks: `Combined Invoice ${invoiceNumber} generated` });
            await item.save({ session });
          }
        }

        // Owner Space Rent Management, Phase 1a: same pending-space flag
        // as every other Final Invoice path, once per owner touched (not
        // once per item) - never auto-zeroes or estimates the new space.
        await Customer.findByIdAndUpdate(
          ownerId,
          {
            spaceUpdatePending: true,
            spaceUpdatePendingSince: new Date(),
            spaceUpdatePendingReason: `Combined Invoice ${invoiceNumber} generated - confirm the Owner's new Total Occupied Space`,
          },
          { session }
        );
      }
    });
  } finally {
    await session.endSession();
  }

  events.invoiceGenerated(invoice, buyer).catch(() => {});

  // Phase 3: commission calculation per Owner Proposal, exactly like the
  // existing single-item invoice-creation hooks above - never allowed to
  // fail the invoice itself, outside any transaction. One call per
  // proposal (not per overall invoice); calculateCommission internally
  // handles that proposal's own possible multi-agent split.
  for (const proposal of saleProposals) {
    try {
      await calculateCommission(proposal, invoice, req.user);
    } catch (err) {
      console.error(`Agent commission calculation failed for Combined Invoice ${invoice.invoiceNumber}, proposal ${proposal.proposalNumber}:`, err.message);
    }
  }

  res.status(201).json({ success: true, data: invoice });
});

// A quotation is non-binding and does not require approval or change item status.
const createQuotation = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.body.item);
  if (!item) throw ApiError.badRequest('Invalid item');
  const buyer = await Buyer.findById(req.body.buyer);
  if (!buyer) throw ApiError.badRequest('Invalid buyer');

  const lineItem = buildLineItem({
    description: `${item.name} (${item.category})`,
    sku: item.sku,
    quantity: req.body.quantity || 1,
    unitPrice: req.body.unitPrice,
    discount: req.body.discount || 0,
    gstPercent: req.body.gstPercent || 0,
  });

  const settings = await Settings.getSettings();
  const invoiceNumber = await generateYearlyId(settings.quotationPrefix, 'quotation');

  const quotation = await Invoice.create({
    invoiceNumber,
    type: 'Quotation',
    item: item._id,
    buyer: buyer._id,
    // Quotation behavior is deliberately unchanged by Phase G (no
    // companySnapshot) - only the seller snapshot it already had.
    seller: buildSellerSnapshot(settings),
    buyerSnapshot: { name: buyer.businessName || buyer.name, address: buyer.address, gstin: buyer.gstin, phone: buyer.phone, email: buyer.email },
    invoiceDate: new Date(),
    validUntil: req.body.validUntil,
    lineItems: [lineItem],
    subtotal: lineItem.unitPrice * lineItem.quantity,
    discountTotal: lineItem.discount,
    taxableAmount: lineItem.taxableAmount,
    gstAmount: lineItem.gstAmount,
    grandTotal: lineItem.lineTotal,
    termsAndConditions: req.body.termsAndConditions,
    createdBy: req.user._id,
  });

  res.status(201).json({ success: true, data: quotation });
});

// Cancels a Quotation only - non-binding, no Item/Payment/Commission side
// effects to reverse. The original record is preserved, never deleted.
const cancelQuotation = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to cancel a quotation.');

  const invoice = await Invoice.findById(req.params.id);
  if (!invoice) throw ApiError.notFound('Invoice not found');
  if (invoice.type !== 'Quotation') {
    throw ApiError.badRequest("This endpoint is for Quotations only - use the Void endpoint for a real Invoice.");
  }
  if (invoice.status !== 'Active') {
    throw ApiError.conflict(`This quotation is already '${invoice.status}'.`);
  }

  invoice.status = 'Cancelled';
  invoice.cancelReason = reason;
  invoice.cancelledBy = req.user._id;
  invoice.cancelledAt = new Date();
  await invoice.save();

  await recordAudit({
    entityType: 'Invoice',
    entityId: invoice._id,
    action: 'CANCEL',
    user: req.user,
    fromValue: { status: 'Active' },
    toValue: { status: 'Cancelled', reason },
    remarks: reason,
  });
  res.json({ success: true, data: invoice });
});

// Voids a real Invoice (Phase 12a, scoped). The original record is
// preserved, never deleted or rewritten. Deliberately does NOT cascade into
// reverting Item.status, SaleProposal.status, any AgentCommission, or any
// Settlement created from this sale - doing so safely would require
// business decisions this phase was not asked to make (e.g. what status an
// un-sold item should return to), so those are surfaced as `warnings` for
// manual review rather than silently mutated. See the Phase 12a final
// report for this explicitly flagged scope boundary.
const voidInvoice = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to void an invoice.');

  const invoice = await Invoice.findById(req.params.id);
  if (!invoice) throw ApiError.notFound('Invoice not found');
  if (invoice.type !== 'Invoice') {
    throw ApiError.badRequest('This endpoint is for real Invoices only - use the Cancel endpoint for a Quotation.');
  }
  if (invoice.status !== 'Active') {
    throw ApiError.conflict(`This invoice is already '${invoice.status}'.`);
  }

  const activePayments = await Payment.find({ invoice: invoice._id, status: { $ne: 'Void' } });
  if (activePayments.length > 0) {
    throw ApiError.conflict(
      `This invoice has ${activePayments.length} active payment(s) recorded against it. Void every payment first, then void the invoice.`
    );
  }

  const warnings = [];
  const item = await Item.findById(invoice.item);
  if (item && ['Sold', 'Dispatch Pending', 'Dispatched', 'Closed'].includes(item.status)) {
    warnings.push(`Item ${item.itemId} is still '${item.status}' - voiding this invoice does not change it. Review manually.`);
  }
  if (invoice.saleProposal) {
    const commission = await AgentCommission.findOne({ invoice: invoice._id, status: { $ne: 'Reversed' } });
    if (commission) {
      warnings.push(`An Agent Commission (status: '${commission.status}') still exists for this sale. Review/reverse it separately if appropriate.`);
    }
    const settlement = await Settlement.findOne({ saleProposal: invoice.saleProposal, status: { $ne: 'Reversed' } });
    if (settlement) {
      warnings.push(`A Settlement (status: '${settlement.status}') still exists for this sale. Review/reverse it separately if appropriate.`);
    }
    const proposal = await SaleProposal.findById(invoice.saleProposal);
    if (proposal) {
      warnings.push(`Sale Proposal ${proposal.proposalNumber} remains '${proposal.status}' - voiding this invoice does not change it. Review manually.`);
    }

    // Phase INV-C: following the exact same warning-only, never-auto-
    // reverse philosophy as every warning above - voiding an invoice never
    // restores the stock it consumed, even though money may not yet have
    // changed hands. Names the exact quantity and the exact batch(es) it
    // came from, so a human can decide whether a manual reversal is
    // appropriate (e.g. via a separate, explicit proposal cancellation).
    const allocations = await StockAllocation.find({ saleProposal: invoice.saleProposal, status: 'Active' });
    if (allocations.length > 0) {
      const totalQuantity = allocations.reduce((sum, a) => sum + a.quantity, 0);
      const batchSummary = allocations.map((a) => `${a.quantity} unit(s) from batch ${a.batchId} (₹${a.unitCost}/unit)`).join(', ');
      warnings.push(
        `${totalQuantity} unit(s) of stock remain allocated to this sale (${batchSummary}) - voiding this invoice does NOT automatically restore them, and a Converted sale proposal has no dedicated action to reverse its allocation. Review and resolve manually if this stock should be returned to available inventory.`
      );
    }

    // Dispatch/Expense warnings (Phase 12a.3) - informational only, never
    // mutated. A Dispatch links by saleProposal (it has no direct invoice
    // ref); its dispatch-originated Expense links back to that exact
    // Dispatch via the same dedupeKey markDispatched itself writes
    // ('dispatch:<dispatchId>'), so only the genuinely related Expense is
    // reported, not every expense ever logged against this item.
    const dispatch = await Dispatch.findOne({ saleProposal: invoice.saleProposal });
    if (dispatch) {
      warnings.push(`A Dispatch (${dispatch.dispatchNumber}, status: '${dispatch.status}') exists for this sale - voiding this invoice does not change it. Review manually.`);
      const dispatchExpense = await Expense.findOne({ dedupeKey: `dispatch:${dispatch._id}` });
      if (dispatchExpense) {
        warnings.push(
          `An Expense (${dispatchExpense.category}, amount: ${dispatchExpense.amount}, payment status: '${dispatchExpense.paymentStatus}') was logged from this Dispatch - voiding this invoice does not change it. Review manually.`
        );
      }
    }
  }

  invoice.status = 'Void';
  invoice.voidReason = reason;
  invoice.voidedBy = req.user._id;
  invoice.voidedAt = new Date();
  await invoice.save();

  await recordAudit({
    entityType: 'Invoice',
    entityId: invoice._id,
    action: 'VOID',
    user: req.user,
    fromValue: { status: 'Active' },
    toValue: { status: 'Void', reason, warnings },
    remarks: reason,
  });
  res.json({ success: true, data: invoice, warnings });
});

// Permanent Invoice Delete: irreversible, unlike Void/Cancel above (which
// always preserve the record) - the two features are completely
// independent, and deleting never requires voiding/cancelling first.
// Allowed only when NOTHING irreversible anywhere still references this
// invoice or the sale(s) it represents, using the exact same
// assertNoDependents pattern already used by Item/Customer/Buyer/
// SalesAgent/WarehouseLocation's own permanent delete
// (utils/dependencyGuard.js) - if anything blocks it, the invoice is left
// completely untouched and the response names every blocking dependency
// found. Still deliberately does NOT cascade into Item.status or
// SaleProposal.status (same "never auto-mutate - a human resolves it
// first" boundary as voidInvoice above) - only StockAllocation, which is
// genuinely reversible and has its own dedicated, already-proven-safe
// reversal function, is ever auto-resolved here.
//
// Bug fix (Invoice/Sale-Proposal deletion deadlock, confirmed by a prior
// read-only audit): the StockAllocation check used to count ANY matching
// row regardless of status, including an already-Reversed one, and never
// attempted to resolve a genuinely reversible Active one - the only code
// that ever removed a StockAllocation row was deleteProposal, which
// itself refuses to run while this exact Invoice still exists (see its
// own comment below). For an Invoice whose only blocker was a reversible
// Active StockAllocation (no Payment, no AgentCommission, no Dispatch, no
// Settlement), deletion was therefore permanently impossible - a genuine
// deadlock, not merely an inconvenience, since neither record could ever
// go first. Fixed by: (1) a Reversed StockAllocation never blocks at all
// any more, (2) every Active one that genuinely belongs to one of this
// invoice's own linked Sale Proposals is safely reversed in the SAME
// transaction as the delete itself, reusing the exact same
// reverseFifoAllocation the Sale-Proposal cancel/delete paths already
// use (never a second, competing FIFO algorithm). Dispatch and Settlement
// remain absolute, never-auto-resolved blockers - and (second bug fix)
// are now checked against EVERY Sale Proposal this invoice is linked to
// via invoiceProposalIds, not just the legacy singular field: a Multi-
// Owner Combined Invoice's Dispatch/Settlement dependents were previously
// never checked here at all, since `invoice.saleProposal` is always unset
// for one.
const deleteInvoice = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this invoice.');

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Re-read fresh inside the session on every attempt (including any
      // automatic whole-callback retry MongoDB's own write-conflict
      // handling may trigger) - never trusts anything read before the
      // transaction started, so two concurrent requests touching the same
      // invoice/allocations can never both believe they are reversing or
      // deleting the same thing.
      const invoice = await Invoice.findById(req.params.id).session(session);
      if (!invoice) throw ApiError.notFound('Invoice not found');

      // Hard blockers - never bypassed, never auto-resolved, regardless
      // of Sale Proposal shape. (StockAllocation is handled separately
      // below - it is the one dependency this endpoint can itself safely
      // resolve, not a reason to refuse outright.)
      await assertNoDependents(invoice._id, [
        { model: Payment, field: 'invoice', label: 'payment record(s)' },
        { model: AgentCommission, field: 'invoice', label: 'agent commission record(s)' },
      ], { entityLabel: 'invoice', session });

      // Every Sale Proposal this invoice is linked to - one for a legacy
      // invoice, one per Owner for a Multi-Owner Combined Invoice. Dispatch
      // and Settlement are checked against all of them: shipping or
      // settling even one Owner's share of a Combined Invoice makes the
      // whole sale irreversible in practice, exactly like the legacy case.
      const proposalIds = invoiceProposalIds(invoice);
      if (proposalIds.length > 0) {
        await assertNoDependents({ $in: proposalIds }, [
          { model: Dispatch, field: 'saleProposal', label: 'dispatch record(s) for this sale' },
          { model: Settlement, field: 'saleProposal', label: 'settlement record(s) for this sale' },
        ], { entityLabel: 'invoice', session });
      }

      // Stock resolution. Every StockAllocation row ever attached to this
      // Invoice (set once, at invoice-creation time, by
      // createInvoiceFromProposal/createDirectInvoice/createCombinedInvoice
      // - see each one's own commitFifoAllocation/updateMany call).
      // A Reversed one is historical only and never blocks. An Active one
      // is eligible for automatic reversal here ONLY if it genuinely
      // belongs to one of this invoice's own linked Sale Proposals - the
      // data model guarantees this is always true today (StockAllocation.
      // saleProposal is a required, exclusively-owned reference - see the
      // model's own comment), but this re-verifies it explicitly rather
      // than assuming it, exactly as the audit recommended. Anything that
      // fails that ownership check blocks deletion outright instead of
      // being silently skipped or force-reversed.
      const linkedAllocations = await StockAllocation.find({ invoice: invoice._id }).session(session);
      const activeOwned = [];
      const unexpected = [];
      for (const allocation of linkedAllocations) {
        if (allocation.status !== 'Active') continue; // Reversed - historical only, never blocks
        if (proposalIds.includes(String(allocation.saleProposal))) {
          activeOwned.push(allocation);
        } else {
          unexpected.push(allocation);
        }
      }
      if (unexpected.length > 0) {
        throw ApiError.conflict(
          `This invoice cannot be deleted - it is still referenced by ${unexpected.length} stock allocation record(s) whose Sale Proposal does not match this invoice's own linked proposal(s). This is unexpected and needs manual review before deletion.`
        );
      }

      const proposalIdsToReverse = [...new Set(activeOwned.map((a) => String(a.saleProposal)))];
      for (const proposalId of proposalIdsToReverse) {
        // Idempotent and scoped to exactly this one proposal's own Active
        // allocations (see reverseFifoAllocation's own comment) - restores
        // each unit to the exact batch it was drawn from and keeps
        // Item.quantity resynchronized, identical to how cancelProposal/
        // deleteProposal already use this same function.
        await reverseFifoAllocation({
          session,
          saleProposalId: proposalId,
          reason: `Invoice ${invoice.invoiceNumber} permanently deleted`,
          actingUser: req.user,
        });
      }

      // Safety re-check, inside the same transaction: if anything is
      // still Active against this invoice after the reversal attempt
      // above (should be unreachable - reverseFifoAllocation reverses
      // every Active allocation for the proposal it is given), abort and
      // roll back everything - the invoice delete below never runs on a
      // partially-resolved state.
      const stillActive = await StockAllocation.countDocuments({ invoice: invoice._id, status: 'Active' }).session(session);
      if (stillActive > 0) {
        throw ApiError.conflict('This invoice cannot be deleted - stock allocation reversal did not complete as expected. No changes were made; please try again or contact support.');
      }

      // The now-Reversed rows are kept (historical trace, same principle
      // as every other Reversed/Void record in this codebase) but their
      // `invoice` back-reference is cleared rather than left pointing at
      // a document that is about to stop existing. deleteProposal's own
      // later cleanup (StockAllocation.deleteMany, if this Sale Proposal
      // is ever also permanently deleted) is unaffected either way, since
      // it matches by `saleProposal`, never by `invoice`.
      if (proposalIdsToReverse.length > 0) {
        await StockAllocation.updateMany(
          { invoice: invoice._id, saleProposal: { $in: proposalIdsToReverse } },
          { $unset: { invoice: 1 } },
          { session }
        );
      }

      await invoice.deleteOne({ session });

      await recordAudit({
        entityType: 'Invoice',
        entityId: invoice._id,
        action: 'DELETE',
        user: req.user,
        remarks: reason,
        toValue: {
          invoiceNumber: invoice.invoiceNumber,
          type: invoice.type,
          status: invoice.status,
          stockAllocationsReversedForProposals: proposalIdsToReverse,
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  res.json({ success: true, message: 'Invoice deleted' });
});

// Phase G: format is validated here (never silently coerced) and the PDF
// is rendered entirely from the invoice's OWN stored snapshot - never from
// live Settings - so a later change to company/invoice branding never
// alters a previously issued invoice's PDF (same guarantee as its data).
const downloadPdf = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findById(req.params.id).populate('item').populate('buyer');
  if (!invoice) throw ApiError.notFound('Invoice not found');

  const format = req.query.format === undefined ? 'a4' : String(req.query.format).toLowerCase();
  if (!INVOICE_PDF_FORMATS.includes(format)) {
    throw ApiError.badRequest(`Invalid format '${req.query.format}'. Allowed values: ${INVOICE_PDF_FORMATS.join(', ')}.`);
  }
  await generateInvoicePdf(res, invoice, { format });
});

module.exports = {
  listInvoices,
  getInvoice,
  createInvoiceFromProposal,
  createDirectInvoice,
  createCombinedInvoice,
  createQuotation,
  cancelQuotation,
  voidInvoice,
  deleteInvoice,
  downloadPdf,
};
