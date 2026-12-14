const mongoose = require('mongoose');
const PaymentAllocation = require('../models/PaymentAllocation');
const Payment = require('../models/Payment');
const Invoice = require('../models/Invoice');
const SaleProposal = require('../models/SaleProposal');
const Item = require('../models/Item');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');

// Phase 4: every distinct SaleProposal an Invoice is linked to - the
// plural `saleProposals` array for a Multi-Owner Combined Invoice, or the
// singular legacy `saleProposal` field for an ordinary single-owner
// invoice. Both are supported identically everywhere in this file.
function invoiceProposalIds(invoice) {
  const ids = new Set();
  if (invoice.saleProposal) ids.add(String(invoice.saleProposal));
  for (const id of invoice.saleProposals || []) ids.add(String(id));
  return [...ids];
}

// The Owner's total goods value on this invoice - the eligible ceiling
// Payment Allocation can never exceed for that proposal, across all
// payments combined. For a Combined Invoice, sums exactly the lineItems
// tagged with this saleProposal (Phase 2); for a legacy single-owner
// invoice, no lineItem carries a saleProposal tag at all, so the whole
// invoice's grandTotal is this one proposal's total - there is only ever
// one proposal to begin with.
function proposalOwnerTotal(invoice, proposalId) {
  const taggedLines = (invoice.lineItems || []).filter((li) => li.saleProposal);
  if (taggedLines.length > 0) {
    return Math.round(
      taggedLines
        .filter((li) => String(li.saleProposal) === String(proposalId))
        .reduce((sum, li) => sum + li.lineTotal, 0) * 100
    ) / 100;
  }
  return Math.round((invoice.grandTotal || 0) * 100) / 100;
}

async function activeAllocationsSum(filter, session, excludeId) {
  const match = { ...filter, status: 'Active' };
  if (excludeId) match._id = { $ne: excludeId };
  const rows = await PaymentAllocation.find(match).session(session || null);
  return Math.round(rows.reduce((sum, r) => sum + r.amount, 0) * 100) / 100;
}

// Atomically applies `delta` to `doc.allocatedAmount`, but ONLY if the
// result stays within `cap` - a single findOneAndUpdate with a
// conditional $expr, never a separate read-sum-then-write. This is what
// makes the over-allocation caps safe under real concurrency: two
// requests racing to update the SAME document (the same Payment, or the
// same SaleProposal) hit MongoDB's own write-conflict detection on that
// one document, and session.withTransaction automatically retries the
// loser - so the loser's retry re-reads the WINNER's already-applied
// allocatedAmount, not a stale value, and correctly fails the cap check
// if it would now overflow. Returns null (no throw) if the cap would be
// exceeded, so the caller can raise its own descriptive error.
async function tryAtomicIncrement(Model, id, delta, cap, session) {
  return Model.findOneAndUpdate(
    { _id: id, $expr: { $lte: [{ $add: ['$allocatedAmount', delta] }, cap + 0.001] } },
    { $inc: { allocatedAmount: delta } },
    { session, new: true }
  );
}

// Admin manually allocates a slice of one received Buyer Payment to one
// Owner SaleProposal linked to that Payment's Invoice. If an Active
// allocation already exists for this exact (payment, saleProposal) pair,
// this is automatically treated as a REALLOCATION - the old row is
// superseded (never edited/deleted) and a new one created in its place,
// requiring a mandatory reason. Never auto-distributes or pro-rates -
// every amount is exactly what the Admin typed.
const createAllocation = asyncHandler(async (req, res) => {
  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw ApiError.badRequest('amount must be a number > 0');

  const session = await mongoose.startSession();
  let allocation;
  try {
    await session.withTransaction(async () => {
      const payment = await Payment.findById(req.body.payment).session(session);
      if (!payment) throw ApiError.badRequest('Invalid payment');
      if (payment.status === 'Void') throw ApiError.conflict('This payment has been voided and cannot be allocated.');
      if (payment.direction !== 'Receivable') throw ApiError.badRequest('Only a Buyer (Receivable) payment can be allocated to an Owner.');
      if (!payment.invoice) throw ApiError.badRequest('This payment is not linked to any invoice.');

      const invoice = await Invoice.findById(payment.invoice).session(session);
      if (!invoice) throw ApiError.badRequest('Invalid invoice on this payment');

      const proposal = await SaleProposal.findById(req.body.saleProposal).session(session);
      if (!proposal) throw ApiError.badRequest('Invalid sale proposal');

      // "Validate that the SaleProposal belongs to the same Invoice and
      // Owner" - the proposal must genuinely be one of this exact
      // invoice's own proposals, never an unrelated one from a different
      // sale. `owner` is read directly from the proposal itself - never
      // client-supplied - consistent with every other owner-snapshot
      // rule in this project.
      if (!invoiceProposalIds(invoice).includes(String(proposal._id))) {
        throw ApiError.conflict('This sale proposal is not linked to this payment\'s invoice.');
      }

      const existingForPair = await PaymentAllocation.findOne({ payment: payment._id, saleProposal: proposal._id, status: 'Active' }).session(session);
      const isReallocation = Boolean(existingForPair);
      const reason = req.body.reason?.trim();
      if (isReallocation && !reason) {
        throw ApiError.badRequest('A reason is required to reallocate an existing payment allocation.');
      }

      // A reallocation nets out the old amount before applying the new
      // one, so the running totals below reflect "replace", never
      // "add on top of" - the old row's amount is about to stop counting
      // the instant it is superseded, further down.
      const oldAmount = existingForPair ? existingForPair.amount : 0;
      const delta = Math.round((amount - oldAmount) * 100) / 100;

      // Prevent allocation beyond the actual received payment balance -
      // atomically (see tryAtomicIncrement's own comment for why this is
      // the race-free replacement for a read-sum-then-write check).
      const updatedPayment = await tryAtomicIncrement(Payment, payment._id, delta, payment.amount, session);
      if (!updatedPayment) {
        const otherAllocationsForPayment = await activeAllocationsSum({ payment: payment._id }, session, existingForPair?._id);
        throw ApiError.conflict(
          `This allocation (Rs.${amount}) would exceed the payment's own received amount (Rs.${payment.amount}). Already allocated to other owners from this same payment: Rs.${otherAllocationsForPayment}.`
        );
      }

      // Prevent allocation beyond the eligible Owner outstanding amount -
      // also atomic, same rationale. If this fails after the Payment-side
      // increment above already succeeded, throwing here aborts the
      // WHOLE transaction, which reverts that Payment increment too -
      // nothing is left half-applied.
      const ownerTotal = proposalOwnerTotal(invoice, proposal._id);
      const updatedProposal = await tryAtomicIncrement(SaleProposal, proposal._id, delta, ownerTotal, session);
      if (!updatedProposal) {
        const otherAllocationsForProposal = await activeAllocationsSum({ saleProposal: proposal._id }, session, existingForPair?._id);
        throw ApiError.conflict(
          `This allocation (Rs.${amount}) would exceed this Owner's eligible outstanding (Rs.${Math.round((ownerTotal - otherAllocationsForProposal) * 100) / 100} of Rs.${ownerTotal} total).`
        );
      }

      // A legacy single-item proposal has no `owner` snapshot of its own
      // (Phase 1 only added it for the multi-item path) - derive it the
      // same way every other legacy-aware read in this codebase already
      // does, via the proposal's one Item.
      let ownerId = proposal.owner;
      if (!ownerId) {
        const item = await Item.findById(proposal.item).session(session).select('owner');
        ownerId = item ? item.owner : undefined;
      }
      if (!ownerId) throw ApiError.badRequest('Could not resolve the Owner for this sale proposal.');

      if (existingForPair) {
        existingForPair.status = 'Superseded';
        existingForPair.supersededAt = new Date();
        await existingForPair.save({ session });
      }

      const [created] = await PaymentAllocation.create(
        [
          {
            invoice: invoice._id,
            payment: payment._id,
            saleProposal: proposal._id,
            owner: ownerId,
            amount,
            status: 'Active',
            supersedes: existingForPair ? existingForPair._id : undefined,
            reason: reason || undefined,
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      allocation = created;

      await recordAudit({
        entityType: 'PaymentAllocation',
        entityId: allocation._id,
        action: isReallocation ? 'REALLOCATE' : 'CREATE',
        user: req.user,
        remarks: reason,
        toValue: { payment: String(payment._id), saleProposal: String(proposal._id), amount, supersedes: existingForPair ? String(existingForPair._id) : undefined },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  res.status(201).json({ success: true, data: allocation });
});

const listAllocations = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.invoice) filter.invoice = req.query.invoice;
  if (req.query.payment) filter.payment = req.query.payment;
  if (req.query.saleProposal) filter.saleProposal = req.query.saleProposal;
  if (req.query.includeSuperseded !== 'true') filter.status = 'Active';
  const allocations = await PaymentAllocation.find(filter).sort({ createdAt: -1 });
  res.json({ success: true, data: allocations });
});

// Invoice total, received amount, allocated amount, unallocated balance
// and Owner-wise outstanding - everything the Buyer Payment & Owner
// Allocation UI needs in one call.
const getInvoiceSummary = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findById(req.params.invoiceId);
  if (!invoice) throw ApiError.notFound('Invoice not found');

  const [payments, allocations, proposals] = await Promise.all([
    Payment.find({ invoice: invoice._id, direction: 'Receivable', status: 'Active' }),
    PaymentAllocation.find({ invoice: invoice._id, status: 'Active' }),
    SaleProposal.find({ _id: { $in: invoiceProposalIds(invoice) } }),
  ]);

  const totalReceived = Math.round(payments.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
  const totalAllocated = Math.round(allocations.reduce((sum, a) => sum + a.amount, 0) * 100) / 100;

  const ownerBreakdown = proposals.map((proposal) => {
    const ownerTotal = proposalOwnerTotal(invoice, proposal._id);
    const allocatedToThis = Math.round(
      allocations.filter((a) => String(a.saleProposal) === String(proposal._id)).reduce((sum, a) => sum + a.amount, 0) * 100
    ) / 100;
    return {
      saleProposal: proposal._id,
      proposalNumber: proposal.proposalNumber,
      owner: proposal.owner,
      ownerTotal,
      allocated: allocatedToThis,
      outstanding: Math.round((ownerTotal - allocatedToThis) * 100) / 100,
    };
  });

  res.json({
    success: true,
    data: {
      invoiceGrandTotal: invoice.grandTotal,
      totalReceived,
      totalAllocated,
      unallocatedBalance: Math.round((totalReceived - totalAllocated) * 100) / 100,
      ownerBreakdown,
    },
  });
});

module.exports = { createAllocation, listAllocations, getInvoiceSummary };
