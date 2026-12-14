const mongoose = require('mongoose');
const Settlement = require('../models/Settlement');
const SettlementPayout = require('../models/SettlementPayout');
const SaleProposal = require('../models/SaleProposal');
const PaymentAllocation = require('../models/PaymentAllocation');
const Payment = require('../models/Payment');
const Item = require('../models/Item');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { createRecoveryCaseInSession } = require('./ownerSettlementRecoveryController');

// A legacy single-item proposal has no `owner` snapshot of its own (Phase
// 1 only added it for the multi-item path) - derive it via the
// proposal's one Item, the same way every other legacy-aware read in
// this codebase already does (e.g. paymentAllocationController).
async function resolveProposalOwner(proposal, session) {
  if (proposal.owner) return proposal.owner;
  const item = await Item.findById(proposal.item).session(session).select('owner');
  return item ? item.owner : undefined;
}

const listSettlements = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.owner) filter.owner = req.query.owner;
  if (req.query.status) filter.status = req.query.status;
  const settlements = await Settlement.find(filter)
    .populate('item', 'itemId name')
    .populate('owner', 'customerId name businessName')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: settlements });
});

// Commission formula (CONFIRM WITH BUSINESS - safe default implemented):
//   commissionAmount = commissionType === 'percent'
//     ? salePrice * commissionRate / 100
//     : commissionRate (a flat fixed amount)
//   ownerPayable = salePrice - commissionAmount
// Commission is applied exactly once, on the final sale price recorded on
// the invoice/proposal - never combined with any other deduction here, and
// never recomputed after a settlement is created (one settlement per
// proposal, enforced by the unique index on SaleProposal.settlement).
const createSettlement = asyncHandler(async (req, res) => {
  const proposal = await SaleProposal.findById(req.body.saleProposal).populate('item');
  if (!proposal) throw ApiError.badRequest('Invalid sale proposal');
  if (proposal.status !== 'Converted') {
    throw ApiError.conflict(`Settlement can only be created once the sale is invoiced (current status: '${proposal.status}')`);
  }

  // Excludes Reversed (Phase 12a) so a corrected settlement can be created
  // for the same proposal after a reversal - matches the partial unique index.
  const existing = await Settlement.findOne({ saleProposal: proposal._id, status: { $ne: 'Reversed' } });
  if (existing) {
    return res.status(200).json({ success: true, data: existing, message: 'Settlement already exists for this sale' });
  }

  const settings = await Settings.getSettings();
  const commissionType = req.body.commissionType || settings.defaultCommissionType;
  const commissionRate = req.body.commissionRate !== undefined ? req.body.commissionRate : settings.defaultCommissionPercent;

  // Phase 5 (Owner Settlement Workflow): a multi-item Owner-consolidated
  // proposal (proposal.items populated - Phase 1/2) has no single
  // top-level proposedPrice/discountAmount/costSnapshot to read - it sums
  // across every item in the group instead. A legacy single-item
  // proposal takes the exact original, unmodified formula below.
  const isGroupProposal = Array.isArray(proposal.items) && proposal.items.length > 0;

  let salePrice;
  let totalItemCost;
  let itemEntries; // per-item breakdown for Settlement.items[], or undefined for legacy

  if (isGroupProposal) {
    salePrice = Math.round(
      proposal.items.reduce((sum, e) => sum + (e.proposedPrice * (e.quantity || 1) - (e.discountAmount || 0)), 0) * 100
    ) / 100;
    totalItemCost = Math.round(proposal.items.reduce((sum, e) => sum + (e.costSnapshot?.totalCost || 0), 0) * 100) / 100;
  } else {
    // Phase INV-C: proposedPrice is a per-unit price (see SaleProposal.js) -
    // numerically identical to the pre-INV-C formula for every proposal
    // whose quantity is 1 (every proposal that predates this phase, and
    // every Serialized-item sale). totalItemCost below already comes from
    // proposal.costSnapshot.totalCost, which is itself already the correct
    // TOTAL figure for this proposal's quantity (see costService.previewProposalCost) -
    // no further scaling needed here.
    salePrice = proposal.proposedPrice * (proposal.quantity || 1) - proposal.discountAmount;
    totalItemCost = proposal.costSnapshot.totalCost;
  }

  const commissionAmount =
    commissionType === 'fixed' ? commissionRate : Math.round(((salePrice * commissionRate) / 100) * 100) / 100;
  const ownerPayable = Math.round((salePrice - commissionAmount) * 100) / 100;

  if (isGroupProposal) {
    // Item-wise traceability: each item's own share of commission/payable,
    // prorated by its own contribution to the group's total salePrice -
    // never a second, independently-computed commission (one rate, one
    // calculation, just distributed for display/audit purposes).
    itemEntries = proposal.items.map((e) => {
      const itemSalePrice = Math.round((e.proposedPrice * (e.quantity || 1) - (e.discountAmount || 0)) * 100) / 100;
      const share = salePrice > 0 ? itemSalePrice / salePrice : 0;
      const itemCommission = Math.round(commissionAmount * share * 100) / 100;
      return {
        item: e.item,
        salePrice: itemSalePrice,
        totalItemCost: Math.round((e.costSnapshot?.totalCost || 0) * 100) / 100,
        commissionAmount: itemCommission,
        ownerPayable: Math.round((itemSalePrice - itemCommission) * 100) / 100,
      };
    });
  }

  const ownerId = await resolveProposalOwner(proposal, null);
  if (!ownerId) throw ApiError.badRequest('Could not resolve the Owner for this sale proposal.');

  const settlement = await Settlement.create({
    saleProposal: proposal._id,
    item: isGroupProposal ? undefined : proposal.item._id,
    items: itemEntries,
    owner: ownerId,
    salePrice,
    totalItemCost,
    commissionBasis: 'Sale Price',
    commissionType,
    commissionRate,
    commissionAmount,
    ownerPayable,
    createdBy: req.user._id,
    // Phase 12a.5: set explicitly, not via a schema default - see
    // Settlement.js for why a default would misreport this field on every
    // read of an already-reversed record.
    activeForDuplicateCheck: true,
  });

  await recordAudit({ entityType: 'Settlement', entityId: settlement._id, action: 'CREATE', user: req.user, toValue: { ownerPayable, commissionAmount, groupSettlement: isGroupProposal, itemCount: itemEntries?.length } });
  res.status(201).json({ success: true, data: settlement });
});

// Phase 5 (Owner Settlement Workflow): generalizes the original
// single-shot markSettled into a partial-payout-capable function, kept
// under the SAME exported name/route so every existing caller that omits
// `amount` behaves byte-for-byte as before - the full remaining balance
// is paid in one shot and the settlement moves straight to 'Settled',
// exactly like the original markSettled did. Passing a SMALLER `amount`
// is the new capability: it records one partial payout (a
// SettlementPayout row, append-only, never edited/deleted), moves the
// settlement to 'Partially Settled' until the cumulative amountSettled
// reaches ownerPayable, and can be called again later for the remainder.
//
// "Do not allow settlement beyond the eligible allocated and unsettled
// amount": the amountSettled cap is ownerPayable - UNLESS this proposal
// has ever actually used Payment Allocation (Phase 4), in which case the
// real cap additionally narrows to whatever has been actively allocated
// to it (never pay an owner out of money that was never collected and
// earmarked for them). A proposal that has never used allocation at all
// (every legacy settlement, and any Combined Invoice proposal an Admin
// simply never got around to allocating) keeps the original, unchanged
// ownerPayable-only cap - this is the one deliberate design decision this
// phase had to make to satisfy both "use actual allocation" (new) and
// "preserve legacy Settlement workflows" (required) at once; flagged
// explicitly in the final report, not assumed silently.
const recordPayout = asyncHandler(async (req, res) => {
  const session = await mongoose.startSession();
  let settlement;
  let payout;
  try {
    await session.withTransaction(async () => {
      const fresh = await Settlement.findById(req.params.id).session(session);
      if (!fresh) throw ApiError.notFound('Settlement not found');
      if (fresh.status === 'Settled') throw ApiError.conflict('This settlement has already been fully paid out');
      if (fresh.status === 'Reversed') throw ApiError.conflict('This settlement has been reversed and cannot be paid out.');

      const remaining = Math.round((fresh.ownerPayable - fresh.amountSettled) * 100) / 100;
      const payoutAmount = req.body.amount !== undefined ? Number(req.body.amount) : remaining;
      if (!Number.isFinite(payoutAmount) || payoutAmount <= 0) throw ApiError.badRequest('amount must be a number > 0');

      const hasEverUsedAllocation = await PaymentAllocation.exists({ saleProposal: fresh.saleProposal }).session(session);
      let effectiveCap = fresh.ownerPayable;
      if (hasEverUsedAllocation) {
        const proposal = await SaleProposal.findById(fresh.saleProposal).session(session).select('allocatedAmount');
        effectiveCap = Math.min(fresh.ownerPayable, proposal?.allocatedAmount || 0);
      }

      // Atomic over-settlement guard - same race-free pattern as Phase 4's
      // PaymentAllocation (a conditional $inc via findOneAndUpdate, never
      // a separate read-sum-then-write): two concurrent payout attempts
      // against the SAME settlement hit MongoDB's own write-conflict
      // detection on this one document, and session.withTransaction
      // automatically retries the loser against the winner's already-
      // applied amountSettled.
      const updated = await Settlement.findOneAndUpdate(
        { _id: fresh._id, $expr: { $lte: [{ $add: ['$amountSettled', payoutAmount] }, effectiveCap + 0.001] } },
        { $inc: { amountSettled: payoutAmount } },
        { session, new: true }
      );
      if (!updated) {
        throw ApiError.conflict(
          `This payout (Rs.${payoutAmount}) would exceed the eligible remaining payable (Rs.${Math.round((effectiveCap - fresh.amountSettled) * 100) / 100}${hasEverUsedAllocation ? ', capped by actually allocated funds' : ''}).`
        );
      }

      updated.status = updated.amountSettled >= updated.ownerPayable - 0.001 ? 'Settled' : 'Partially Settled';
      if (updated.status === 'Settled') {
        updated.settledAt = new Date();
        updated.settledBy = req.user._id;
      }
      updated.paymentReference = req.body.paymentReference;
      updated.notes = req.body.notes;
      await updated.save({ session });
      settlement = updated;

      const [createdPayout] = await SettlementPayout.create(
        [
          {
            settlement: fresh._id,
            amount: payoutAmount,
            mode: req.body.mode || 'Bank Transfer',
            date: req.body.date || new Date(),
            referenceNumber: req.body.paymentReference,
            notes: req.body.notes,
            recordedBy: req.user._id,
          },
        ],
        { session }
      );
      payout = createdPayout;

      await Payment.create(
        [
          {
            item: fresh.item, // optional - absent for a multi-item (Owner-consolidated) settlement
            direction: 'Payable',
            amount: payoutAmount,
            mode: req.body.mode || 'Bank Transfer',
            referenceNumber: req.body.paymentReference,
            notes: `Settlement payout for sale proposal ${fresh.saleProposal}`,
            recordedBy: req.user._id,
          },
        ],
        { session }
      );

      await recordAudit({
        entityType: 'Settlement',
        entityId: settlement._id,
        action: 'SETTLE',
        user: req.user,
        toValue: { payoutAmount, amountSettled: settlement.amountSettled, status: settlement.status },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  res.json({ success: true, data: settlement, payout });
});

// Reverses a settlement. The original record is preserved, never deleted
// or rewritten. A Pending settlement reverses the same simple way as
// before Phase 12a.2 (no transaction needed - nothing else changes).
// A Settled settlement (Phase 12a.2, Day 2) now also reverses, but ONLY
// together with creating an OwnerSettlementRecovery case in the exact same
// transaction (mirrors paymentController.voidPayment's session pattern) -
// a settlement is never left Reversed without its recovery case existing,
// and the recovery case is never created without the settlement actually
// flipping. Reversing a settlement is still never, by itself, treated as
// proof the money was recovered from the owner - that is exactly what the
// separate recovery ledger (with its own append-only receipts) tracks.
// This never touches the Owner Settlement Commission calculation itself -
// that remains the confirmed-pending business decision, untouched here.
const reverseSettlement = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to reverse a settlement.');

  const settlement = await Settlement.findById(req.params.id);
  if (!settlement) throw ApiError.notFound('Settlement not found');
  if (settlement.status === 'Reversed') throw ApiError.conflict('This settlement has already been reversed.');

  // Phase 5: 'Partially Settled' needs the exact same recovery-case path
  // as 'Settled' - real money (amountSettled) has already left the
  // building in both cases, just not necessarily the FULL ownerPayable
  // yet. The bound is amountSettled (what was actually paid out), never
  // ownerPayable (what was merely owed in total) - a partial payout can
  // never need recovering for more than it actually paid.
  if (['Settled', 'Partially Settled'].includes(settlement.status)) {
    const recoveryAmountDue = req.body.recoveryAmountDue;
    if (!(recoveryAmountDue > 0)) {
      throw ApiError.badRequest('A positive recoveryAmountDue is required to reverse a Settled or Partially Settled settlement.');
    }
    if (recoveryAmountDue > settlement.amountSettled) {
      throw ApiError.badRequest(`recoveryAmountDue cannot exceed the amount actually paid out so far (${settlement.amountSettled}).`);
    }

    const session = await mongoose.startSession();
    let recovery;
    let fresh;
    try {
      await session.withTransaction(async () => {
        fresh = await Settlement.findById(settlement._id).session(session);
        if (fresh.status === 'Reversed') throw ApiError.conflict('This settlement has already been reversed.');

        recovery = await createRecoveryCaseInSession(fresh, recoveryAmountDue, reason, req.user, session);

        fresh.status = 'Reversed';
        fresh.reversalReason = reason;
        fresh.reversedBy = req.user._id;
        fresh.reversedAt = new Date();
        // Phase 12a.5: explicitly unset (not merely set false) so the
        // partial unique index's equality filter excludes this record,
        // in the same transaction as the status flip - if the transaction
        // aborts for any reason, this unset is rolled back along with it.
        fresh.activeForDuplicateCheck = undefined;
        await fresh.save({ session });
      });
    } finally {
      await session.endSession();
    }

    // Uses the already-mutated `fresh` in-memory document rather than a
    // fresh findById() - avoids a redundant round-trip, and (now that
    // Settlement.activeForDuplicateCheck has no schema default - see the
    // model) is equally correct either way.
    const updated = fresh;
    await recordAudit({
      entityType: 'Settlement',
      entityId: settlement._id,
      action: 'REVERSE',
      user: req.user,
      fromValue: { status: settlement.status },
      toValue: { status: 'Reversed', reason, recoveryCaseId: recovery._id, recoveryAmountDue },
      remarks: reason,
    });
    return res.json({ success: true, data: updated, recovery });
  }

  // Pending reversal - unchanged behavior from Phase 12a, with one Phase
  // 12a.5 addition: unset the sentinel field so this reversal also never
  // blocks a corrected replacement settlement for the same proposal.
  settlement.status = 'Reversed';
  settlement.reversalReason = reason;
  settlement.reversedBy = req.user._id;
  settlement.reversedAt = new Date();
  settlement.activeForDuplicateCheck = undefined;
  await settlement.save();

  await recordAudit({
    entityType: 'Settlement',
    entityId: settlement._id,
    action: 'REVERSE',
    user: req.user,
    fromValue: { status: 'Pending' },
    toValue: { status: 'Reversed', reason },
    remarks: reason,
  });
  res.json({ success: true, data: settlement });
});

// Phase 5: the Owner Settlement ledger for one settlement - total
// payable, commission, allocated (only meaningful once Payment
// Allocation has actually been used for this proposal), already settled,
// remaining payable, and the complete payout history.
const getLedger = asyncHandler(async (req, res) => {
  const settlement = await Settlement.findById(req.params.id).populate('owner', 'customerId name businessName').populate('saleProposal', 'proposalNumber');
  if (!settlement) throw ApiError.notFound('Settlement not found');

  const hasEverUsedAllocation = await PaymentAllocation.exists({ saleProposal: settlement.saleProposal._id || settlement.saleProposal });
  let allocatedAmount = null;
  if (hasEverUsedAllocation) {
    const proposal = await SaleProposal.findById(settlement.saleProposal._id || settlement.saleProposal).select('allocatedAmount');
    allocatedAmount = proposal?.allocatedAmount || 0;
  }

  const payouts = await SettlementPayout.find({ settlement: settlement._id }).sort({ date: -1 });

  res.json({
    success: true,
    data: {
      settlement,
      totalPayable: settlement.ownerPayable,
      commissionAmount: settlement.commissionAmount,
      allocatedAmount,
      amountSettled: settlement.amountSettled,
      remainingPayable: Math.round((settlement.ownerPayable - settlement.amountSettled) * 100) / 100,
      payouts,
    },
  });
});

module.exports = { listSettlements, createSettlement, markSettled: recordPayout, getLedger, reverseSettlement };
