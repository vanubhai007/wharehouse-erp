const mongoose = require('mongoose');
const SaleProposal = require('../models/SaleProposal');
const Approval = require('../models/Approval');
const Item = require('../models/Item');
const StockAllocation = require('../models/StockAllocation');
const Invoice = require('../models/Invoice');
const Dispatch = require('../models/Dispatch');
const Settlement = require('../models/Settlement');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { assertNoDependents } = require('../utils/dependencyGuard');
const { generateYearlyId } = require('../utils/idGenerator');
const { previewProposalCost } = require('../services/costService');
const { events } = require('../services/notificationService');
const stockMatchService = require('../services/stockMatchService');
const { commitFifoAllocation, reverseFifoAllocation } = require('../services/stockAllocationService');
const { isWholeRupee } = require('../utils/money');

// Phase INV-C: a 'Batch'-tracked (grouped) item's single Item.status field
// cannot represent "simultaneously available for new sales AND holding one
// or more other proposals at various stages" - unlike a 'Serialized' item,
// where exactly one proposal can ever exist against it at a time. So for a
// Batch item, proposal creation/submission/approval/rejection NEVER mutates
// Item.status at all (it is left exactly as it was - typically 'Available
// for Sale' for as long as the item has any remaining quantity); only a
// Serialized item continues to have its status flipped through the full
// lifecycle exactly as before this phase. The real per-proposal state lives
// on SaleProposal.status itself and on this proposal's own StockAllocation
// records - see the INV-C final report's "known limitations" for why a
// dedicated grouped-item lifecycle model is flagged as a follow-up
// decision, not invented here.
function itemStatusIsProposalDriven(item) {
  return item.trackingType !== 'Batch';
}

function validateQuantity(item, quantity) {
  if (item.trackingType !== 'Batch' && quantity > 1) {
    throw ApiError.badRequest('Only a Batch-tracked (grouped) item can be sold in a quantity greater than 1.');
  }
}

const listProposals = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.item) filter.item = req.query.item;
  if (req.query.buyer) filter.buyer = req.query.buyer;
  const proposals = await SaleProposal.find(filter)
    .populate('item', 'itemId name status owner estimatedResaleValue')
    .populate('buyer', 'buyerId name businessName')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: proposals });
});

const getProposal = asyncHandler(async (req, res) => {
  // Bug fix: an Owner-consolidated multi-item proposal (created via
  // Combined Invoice) has no top-level `item` - its real per-item data
  // lives in `items[]` instead, and that array's own `item` ref was never
  // populated here, so SaleProposalDetail.jsx had nothing to show for a
  // group proposal beyond blank/₹0 fields. Populating both is additive and
  // changes nothing for an existing single-item proposal (its `items`
  // array is simply absent).
  const proposal = await SaleProposal.findById(req.params.id)
    .populate('item')
    .populate('items.item', 'itemId name status estimatedResaleValue')
    .populate('buyer')
    .populate('owner', 'customerId name businessName');
  if (!proposal) throw ApiError.notFound('Sale proposal not found');
  const approvals = await Approval.find({ saleProposal: proposal._id }).sort({ createdAt: -1 });
  // Phase INV-C: every batch this proposal actually drew stock from (both
  // still-Active and already-Reversed, so the full history remains
  // visible even after a cancellation/rejection) - never recomputed here,
  // only read.
  const allocations = await StockAllocation.find({ saleProposal: proposal._id }).sort({ createdAt: 1 });
  res.json({ success: true, data: { proposal, approvals, allocations } });
});

// Computes the cost/margin snapshot fields shared by a direct (immediate)
// proposal and a Draft - kept as one function so a Draft submitted later
// recomputes exactly the same way a direct proposal always has, rather than
// trusting figures that may be stale by the time the item is actually
// reserved.
async function buildProposalFields(item, body) {
  const quantity = Number(body.quantity) || 1;
  validateQuantity(item, quantity);
  const costSheet = await previewProposalCost(item, quantity);
  // Phase INV-C: proposedPrice is a PER-UNIT price (see SaleProposal.js's
  // own field comment) - the deal's gross goods value is proposedPrice *
  // quantity; discountAmount stays a flat (not per-unit) deduction,
  // unchanged in meaning. For every existing quantity=1 proposal this is
  // numerically identical to the pre-INV-C formula.
  const proposedPrice = body.proposedPrice;
  const discountAmount = body.discountAmount || 0;
  // Final Change Phase, Change 3: whole-rupee amounts only. This single
  // function backs createProposal/createDraft (also covered earlier by
  // saleProposalValidator, for an earlier, cleaner 400) AND updateDraft
  // (which has no express-validator chain of its own) - checked once here
  // so none of the three paths can be missed.
  if (!isWholeRupee(proposedPrice)) throw ApiError.badRequest('Proposed price must be a whole Rupee amount (no decimal places).');
  if (!isWholeRupee(discountAmount)) throw ApiError.badRequest('Discount amount must be a whole Rupee amount (no decimal places).');
  const netPrice = proposedPrice * quantity - discountAmount;
  const marginAmount = Math.round((netPrice - costSheet.totalCost) * 100) / 100;
  const marginPercent = netPrice > 0 ? Math.round((marginAmount / netPrice) * 10000) / 100 : 0;
  return {
    quantity,
    proposedPrice,
    discountAmount,
    gstPercent: body.gstPercent || 0,
    costSnapshot: {
      baseCost: costSheet.baseCost,
      rental: costSheet.rental,
      refurbishment: costSheet.refurbishment,
      marketing: costSheet.marketing,
      logistics: costSheet.logistics,
      other: costSheet.other + costSheet.commission,
      totalCost: costSheet.totalCost,
    },
    marginAmount,
    marginPercent,
  };
}

// Creating a proposal snapshots the item's live cost sheet so margin is
// visible to the sales team before it goes for owner approval. For a
// Serialized item this still moves it from "Available for Sale" to "Sale
// Proposed" exactly as before; for a Batch item, Item.status is left
// untouched (see itemStatusIsProposalDriven's comment) and the real
// reservation is the FIFO stock allocation committed below, inside the
// same transaction as the SaleProposal write itself - either both succeed
// together or neither does.
const createProposal = asyncHandler(async (req, res) => {
  // Phase INV-C: optional idempotent-retry guard - see SaleProposal.js's
  // idempotencyKey comment for why this is not yet backed by a unique
  // index. Scoped to the requesting user so one person's key can never
  // collide with another's.
  if (req.body.idempotencyKey) {
    const existing = await SaleProposal.findOne({ idempotencyKey: req.body.idempotencyKey, createdBy: req.user._id });
    if (existing) return res.status(200).json({ success: true, data: existing, message: 'This proposal already exists for this request' });
  }

  const quantity = Number(req.body.quantity) || 1;
  const session = await mongoose.startSession();
  let proposal;
  let item;
  try {
    await session.withTransaction(async () => {
      item = await Item.findById(req.body.item).populate('owner').session(session);
      if (!item) throw ApiError.badRequest('Invalid item');
      if (item.status !== 'Available for Sale') {
        throw ApiError.conflict(`Item must be 'Available for Sale' to propose a sale (current status: '${item.status}')`);
      }
      validateQuantity(item, quantity);

      const fields = await buildProposalFields(item, req.body);
      const proposalNumber = await generateYearlyId('SP-', 'saleProposal');
      const created = await SaleProposal.create(
        [
          {
            proposalNumber,
            item: item._id,
            buyer: req.body.buyer,
            ...fields,
            idempotencyKey: req.body.idempotencyKey || undefined,
            status: 'Submitted',
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      proposal = created[0];

      if (item.trackingType === 'Batch') {
        await commitFifoAllocation({ session, itemId: item._id, quantity, saleProposalId: proposal._id, actingUser: req.user });
      }

      if (itemStatusIsProposalDriven(item)) {
        const from = item.status;
        item.status = 'Sale Proposed';
        item.statusHistory.push({ from, to: 'Sale Proposed', changedBy: req.user._id, changedByName: req.user.name, remarks: `Sale proposal ${proposalNumber} created` });
        await item.save({ session });
      }

      await recordAudit({ entityType: 'SaleProposal', entityId: proposal._id, action: 'CREATE', user: req.user, toValue: { proposalNumber, proposedPrice: proposal.proposedPrice, quantity }, session });
    });
  } finally {
    await session.endSession();
  }

  events.saleProposalCreated(proposal, item.owner).catch(() => {});

  res.status(201).json({ success: true, data: proposal });
});

// Submits the proposal for owner approval - creates a new Approval request
// and blocks the item from moving further until a decision is recorded.
const submitForApproval = asyncHandler(async (req, res) => {
  const proposal = await SaleProposal.findById(req.params.id).populate('item');
  if (!proposal) throw ApiError.notFound('Sale proposal not found');
  if (proposal.status !== 'Submitted') {
    throw ApiError.conflict(`Only a 'Submitted' proposal can be sent for approval (current status: '${proposal.status}')`);
  }

  const approval = await Approval.create({ saleProposal: proposal._id, requestedBy: req.user._id });

  proposal.status = 'Approval Pending';
  await proposal.save();

  const item = await Item.findById(proposal.item._id);
  if (itemStatusIsProposalDriven(item)) {
    const from = item.status;
    item.status = 'Approval Pending';
    item.statusHistory.push({ from, to: 'Approval Pending', changedBy: req.user._id, changedByName: req.user.name, remarks: `Submitted for owner approval (${proposal.proposalNumber})` });
    await item.save();
  }

  await recordAudit({ entityType: 'SaleProposal', entityId: proposal._id, action: 'SUBMIT_FOR_APPROVAL', user: req.user });
  res.status(201).json({ success: true, data: { proposal, approval } });
});

const cancelProposal = asyncHandler(async (req, res) => {
  const proposal = await SaleProposal.findById(req.params.id).populate('item');
  if (!proposal) throw ApiError.notFound('Sale proposal not found');
  if (['Converted', 'Cancelled'].includes(proposal.status)) {
    throw ApiError.conflict(`Cannot cancel a proposal with status '${proposal.status}'`);
  }
  // A Draft never locked the item (see createDraft) - several Drafts can
  // exist for the same item, so cancelling one must never touch the item's
  // status, which may currently be held by a different proposal entirely.
  // A Draft also never allocated stock (see createDraft), so
  // reverseFifoAllocation below is a safe, idempotent no-op for one.
  const wasDraft = proposal.status === 'Draft';
  let shouldRecheckStock = false;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      proposal.status = 'Cancelled';
      await proposal.save({ session });

      // Idempotent and scoped to THIS proposal only (see
      // reverseFifoAllocation's own comment) - a retried cancel request
      // on an already-Cancelled proposal never reaches here at all (the
      // status guard above already rejects it with 409), and this call
      // itself restores only what this exact proposal's own still-Active
      // allocations hold, never another proposal's.
      const { reversed } = await reverseFifoAllocation({ session, saleProposalId: proposal._id, reason: `Proposal ${proposal.proposalNumber} cancelled`, actingUser: req.user });
      if (reversed.length > 0) shouldRecheckStock = true;

      if (!wasDraft) {
        const item = await Item.findById(proposal.item._id).session(session);
        if (itemStatusIsProposalDriven(item) && !['Sold', 'Dispatch Pending', 'Dispatched', 'Closed'].includes(item.status)) {
          const from = item.status;
          item.status = 'Available for Sale';
          item.statusHistory.push({ from, to: 'Available for Sale', changedBy: req.user._id, changedByName: req.user.name, remarks: `Proposal ${proposal.proposalNumber} cancelled` });
          await item.save({ session });
          shouldRecheckStock = true;
        }
      }

      await recordAudit({ entityType: 'SaleProposal', entityId: proposal._id, action: 'CANCEL', user: req.user, session });
    });
  } finally {
    await session.endSession();
  }

  // Lead-to-Stock Availability Alert trigger: stock genuinely returned to
  // the pool, either because the item's own status moved back to
  // 'Available for Sale' (Serialized) or because a FIFO allocation was
  // reversed, restoring real remainingQuantity (Batch) - outside the
  // transaction, exactly like every other trigger call site in this
  // codebase (a matching failure must never roll back the cancellation
  // that already succeeded).
  if (shouldRecheckStock) {
    await stockMatchService.triggerStockRecheck(proposal.item._id || proposal.item);
  }

  res.json({ success: true, data: proposal });
});

// Permanent Sale Proposal Delete: irreversible, unlike Cancel above (which
// always preserves the record) - the two are completely independent, and
// deleting never requires cancelling first. Allowed only for a Draft or a
// Converted proposal; anything still in progress (Submitted/Approval
// Pending/Approved/Rejected/Cancelled) must go through Cancel/Reject
// first - reinventing that unwind here would risk stranding the Item in a
// status with no proposal left to resolve it (see cancelProposal above).
//
// For a Converted proposal specifically: both places that ever set
// status to 'Converted' (createInvoiceFromProposal and
// createDirectInvoice's synthetic-proposal path) do so in the SAME
// transaction as creating the Invoice, and an Invoice document is never
// hard-deleted (only Voided) - so, in this codebase's current data model,
// a genuinely 'Converted' proposal always has at least one Invoice
// document and is therefore always blocked by the Invoice check below.
// This is written as a general dependency audit rather than hardcoded on
// status, so it still correctly evaluates - and would correctly allow,
// with a safe stock reversal - the one case this guards against: a
// proposal whose status says 'Converted' but which genuinely has none of
// these dependents (for example, inconsistent legacy data repaired some
// other way). See the final report for which Converted states this
// leaves permanently undeletable in practice.
const deleteProposal = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this sale proposal.');

  const proposal = await SaleProposal.findById(req.params.id).populate('item');
  if (!proposal) throw ApiError.notFound('Sale proposal not found');
  // A Multi-Owner Combined Invoice's own per-Owner proposal has no
  // singular `item` at all (see models/SaleProposal.js) - its items live
  // in `items[]` instead. Only the Invoice-delete-first flow (deleteInvoice
  // above) can ever make one of these reach this far with status
  // 'Converted' and no live Invoice left - previously unreachable, since
  // its Invoice could never itself be deleted (see deleteInvoice's own
  // fix comment). Everywhere below that assumed a single `proposal.item`
  // now branches on this instead.
  const isGroupProposal = Array.isArray(proposal.items) && proposal.items.length > 0;

  if (!['Draft', 'Converted'].includes(proposal.status)) {
    throw ApiError.conflict(
      `Only a Draft or a Converted proposal can be permanently deleted (current status: '${proposal.status}'). Use Cancel for a proposal that is still in progress.`
    );
  }

  // Blocks on any real financial/operational transaction - a genuine
  // Approval, Invoice/Quotation, Dispatch or Settlement. Payment and
  // AgentCommission need no separate check: both key off `invoice`, never
  // `saleProposal` directly, so they are already transitively blocked the
  // moment an Invoice could possibly exist. StockAllocation is
  // deliberately NOT in this list - unlike the others, it is something
  // this endpoint itself can safely resolve (reversed below), not a
  // reason to refuse outright.
  //
  // Bug fix (Sale-Proposal deletion blind spot, confirmed by a prior
  // read-only audit): this Invoice check used to match only the legacy
  // singular `Invoice.saleProposal` field. A Multi-Owner Combined Invoice
  // never sets that field at all - it links back via the plural
  // `Invoice.saleProposals[]` array and via each `lineItems[].saleProposal`
  // tag instead - so a Converted, Combined-Invoice-origin proposal could
  // previously be permanently deleted while a live Invoice still
  // referenced it, orphaning that reference. The custom `filter` below
  // checks all three relationships in one query.
  await assertNoDependents(proposal._id, [
    { model: Approval, field: 'saleProposal', label: 'approval decision record(s)' },
    {
      model: Invoice,
      label: 'invoice(s)/quotation(s)',
      filter: (id) => ({ $or: [{ saleProposal: id }, { saleProposals: id }, { 'lineItems.saleProposal': id }] }),
    },
    { model: Dispatch, field: 'saleProposal', label: 'dispatch record(s)' },
    { model: Settlement, field: 'saleProposal', label: 'settlement record(s)' },
  ], { entityLabel: 'sale proposal' });

  // Stock resolution + the delete itself, as one atomic transaction - a
  // StockAllocation row is always exclusively owned by one proposal (the
  // schema's own saleProposal field is a single required reference, never
  // shared), so there is nothing further to validate there.
  const session = await mongoose.startSession();
  let shouldRecheckStock = false;
  try {
    await session.withTransaction(async () => {
      // Reused exactly as cancelProposal above uses it - never
      // reimplemented. A Draft is always a safe no-op here (it never
      // allocated anything). Restores exactly the allocated quantity to
      // the correct purchase batch for a 'Batch' item; a no-op for
      // 'Serialized' (which never creates a StockAllocation at all).
      const { reversed } = await reverseFifoAllocation({
        session,
        saleProposalId: proposal._id,
        reason: `Proposal ${proposal.proposalNumber} permanently deleted`,
        actingUser: req.user,
      });
      if (reversed.length > 0) shouldRecheckStock = true;

      // Bug fix: this cleanup used to run only `if (reversed.length > 0)`
      // - correct when this call is the one actually reversing an Active
      // allocation, but wrong now that deleteInvoice (Bug A's own fix)
      // can leave an already-Reversed StockAllocation row behind for this
      // exact proposal (its `invoice` reference cleared, but the row
      // itself kept as a historical trace - see deleteInvoice's comment).
      // reverseFifoAllocation finds nothing left to reverse in that case
      // (correctly, idempotently), so `reversed` is empty - but the row
      // still exists and still carries a real `saleProposal` reference
      // that is about to be orphaned by this permanent delete, exactly
      // like a freshly-reversed one would. Checking for ANY StockAllocation
      // row (any status) rather than gating on `reversed.length` closes
      // that gap; the query is a safe no-op when there is truly nothing
      // to remove.
      const anyAllocationForProposal = await StockAllocation.exists({ saleProposal: proposal._id }).session(session);
      if (anyAllocationForProposal) {
        // reverseFifoAllocation already wrote its own permanent
        // STOCK_ALLOCATION_REVERSED audit entry (recording exactly which
        // allocations and quantities were reversed) before this point -
        // that AuditLog entry is the "stock-reversal history" this
        // preserves, and it outlives this proposal exactly like every
        // other DELETE audit entry in this codebase. The now-Reversed
        // StockAllocation rows themselves are a real `saleProposal`
        // reference, though, and this proposal is about to be
        // permanently removed (not just cancelled) - keeping them would
        // orphan that reference, so they are removed here too.
        await StockAllocation.deleteMany({ saleProposal: proposal._id }, { session });
      }

      // Serialized-item status restoration, same guard as cancelProposal
      // above: never reverts an item that has already moved past the
      // point this proposal could still claim (Sold/Dispatch Pending/
      // Dispatched/Closed) - unreachable in practice since any of those
      // implies an Invoice, already blocked above, but kept for the same
      // defense-in-depth reason the dependency audit is written
      // generally rather than hardcoded on status. A group proposal
      // restores every one of its own items this same way, in a loop,
      // rather than the single `proposal.item` a legacy proposal has.
      if (proposal.status !== 'Draft') {
        const itemIds = isGroupProposal ? proposal.items.map((entry) => entry.item) : [proposal.item._id || proposal.item];
        for (const itemId of itemIds) {
          const item = await Item.findById(itemId).session(session);
          if (item && itemStatusIsProposalDriven(item) && !['Sold', 'Dispatch Pending', 'Dispatched', 'Closed'].includes(item.status)) {
            const from = item.status;
            item.status = 'Available for Sale';
            item.statusHistory.push({
              from,
              to: 'Available for Sale',
              changedBy: req.user._id,
              changedByName: req.user.name,
              remarks: `Proposal ${proposal.proposalNumber} permanently deleted`,
            });
            await item.save({ session });
            shouldRecheckStock = true;
          }
        }
      }

      await SaleProposal.deleteOne({ _id: proposal._id }, { session });
      await recordAudit({
        entityType: 'SaleProposal',
        entityId: proposal._id,
        action: 'DELETE',
        user: req.user,
        remarks: reason,
        toValue: { proposalNumber: proposal.proposalNumber, status: proposal.status },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  // Outside the transaction, exactly like every other stock-recheck
  // trigger in this codebase - a matching failure must never roll back a
  // deletion that already succeeded. A group proposal rechecks every one
  // of its own items, never just a single (non-existent) `proposal.item`.
  if (shouldRecheckStock) {
    const itemIdsToRecheck = isGroupProposal ? proposal.items.map((entry) => entry.item) : [proposal.item._id || proposal.item];
    for (const itemId of itemIdsToRecheck) {
      await stockMatchService.triggerStockRecheck(itemId);
    }
  }

  res.json({ success: true, message: 'Sale proposal deleted' });
});

// Creates a non-binding Draft: computes the same cost/margin preview as a
// direct proposal, but never locks the item (status is left exactly as it
// is) - several Drafts may exist for the same item; only submitDraft below
// actually reserves one.
const createDraft = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.body.item);
  if (!item) throw ApiError.badRequest('Invalid item');
  if (item.status !== 'Available for Sale') {
    throw ApiError.conflict(`Item must be 'Available for Sale' to draft a sale proposal (current status: '${item.status}')`);
  }

  const fields = await buildProposalFields(item, req.body);
  const proposalNumber = await generateYearlyId('SP-', 'saleProposal');
  const proposal = await SaleProposal.create({
    proposalNumber,
    item: item._id,
    buyer: req.body.buyer,
    ...fields,
    status: 'Draft',
    createdBy: req.user._id,
  });

  await recordAudit({ entityType: 'SaleProposal', entityId: proposal._id, action: 'CREATE_DRAFT', user: req.user, toValue: { proposalNumber } });
  res.status(201).json({ success: true, data: proposal });
});

// Edits a Draft's commercial terms, recomputing the cost/margin preview -
// only ever allowed while the proposal is still a Draft.
const updateDraft = asyncHandler(async (req, res) => {
  const proposal = await SaleProposal.findById(req.params.id);
  if (!proposal) throw ApiError.notFound('Sale proposal not found');
  if (proposal.status !== 'Draft') {
    throw ApiError.conflict(`Only a Draft proposal can be edited this way (current status: '${proposal.status}')`);
  }

  const itemId = req.body.item || proposal.item;
  const item = await Item.findById(itemId);
  if (!item) throw ApiError.badRequest('Invalid item');

  const fields = await buildProposalFields(item, { ...proposal.toObject(), ...req.body });
  proposal.item = item._id;
  if (req.body.buyer !== undefined) proposal.buyer = req.body.buyer;
  Object.assign(proposal, fields);
  proposal.updatedBy = req.user._id;
  await proposal.save();

  await recordAudit({ entityType: 'SaleProposal', entityId: proposal._id, action: 'UPDATE_DRAFT', user: req.user });
  res.json({ success: true, data: proposal });
});

// Submits a Draft: re-validates the item is still 'Available for Sale' (it
// may have changed since the draft was first saved), recomputes the cost/
// margin snapshot fresh as of this exact moment, then locks the item -
// identical to what createProposal already does for a direct proposal.
const submitDraft = asyncHandler(async (req, res) => {
  const proposal = await SaleProposal.findById(req.params.id).populate('item');
  if (!proposal) throw ApiError.notFound('Sale proposal not found');
  if (proposal.status !== 'Draft') {
    throw ApiError.conflict(`Only a Draft proposal can be submitted this way (current status: '${proposal.status}')`);
  }

  const item = proposal.item;
  if (item.status !== 'Available for Sale') {
    throw ApiError.conflict(
      `Item is no longer 'Available for Sale' (current status: '${item.status}') - this draft can no longer be submitted.`
    );
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const fields = await buildProposalFields(item, proposal);
      Object.assign(proposal, fields);
      proposal.status = 'Submitted';
      await proposal.save({ session });

      // This is the moment a Draft actually reserves stock - never at
      // createDraft/updateDraft (see their own comments), exactly once per
      // proposal, matching the approved "reserve exactly once" rule.
      if (item.trackingType === 'Batch') {
        await commitFifoAllocation({ session, itemId: item._id, quantity: fields.quantity, saleProposalId: proposal._id, actingUser: req.user });
      }

      const itemDoc = await Item.findById(item._id).populate('owner').session(session);
      if (itemStatusIsProposalDriven(itemDoc)) {
        const from = itemDoc.status;
        itemDoc.status = 'Sale Proposed';
        itemDoc.statusHistory.push({
          from,
          to: 'Sale Proposed',
          changedBy: req.user._id,
          changedByName: req.user.name,
          remarks: `Sale proposal ${proposal.proposalNumber} submitted (from draft)`,
        });
        await itemDoc.save({ session });
      }

      await recordAudit({ entityType: 'SaleProposal', entityId: proposal._id, action: 'SUBMIT_DRAFT', user: req.user, toValue: { proposalNumber: proposal.proposalNumber, quantity: fields.quantity }, session });
    });
  } finally {
    await session.endSession();
  }

  const itemDoc = await Item.findById(item._id).populate('owner');
  events.saleProposalCreated(proposal, itemDoc.owner).catch(() => {});

  res.json({ success: true, data: proposal });
});

module.exports = {
  listProposals,
  getProposal,
  createProposal,
  createDraft,
  updateDraft,
  submitDraft,
  submitForApproval,
  cancelProposal,
  deleteProposal,
  // Direct Sales phase: reused as-is by invoiceController.createDirectInvoice
  // so the cost/margin snapshot and the Serialized/Batch status-transition
  // rule are computed by the exact same code as the proposal-based path,
  // never duplicated. Neither function's own behavior changes.
  buildProposalFields,
  itemStatusIsProposalDriven,
};
