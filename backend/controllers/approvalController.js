const mongoose = require('mongoose');
const Approval = require('../models/Approval');
const SaleProposal = require('../models/SaleProposal');
const Item = require('../models/Item');
const Customer = require('../models/Customer');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { APPROVAL_ROLES } = require('../config/constants');
const { events } = require('../services/notificationService');
const stockMatchService = require('../services/stockMatchService');
const { reverseFifoAllocation } = require('../services/stockAllocationService');

const listPending = asyncHandler(async (req, res) => {
  const approvals = await Approval.find({ decision: 'Pending' })
    .populate({
      path: 'saleProposal',
      populate: [
        { path: 'item', select: 'itemId name owner', populate: { path: 'owner', select: 'customerId name businessName email phone' } },
        { path: 'buyer', select: 'buyerId name businessName' },
      ],
    })
    .sort({ createdAt: -1 });
  res.json({ success: true, data: approvals });
});

const listAll = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.decision) filter.decision = req.query.decision;
  const approvals = await Approval.find(filter).populate('saleProposal').sort({ createdAt: -1 });
  res.json({ success: true, data: approvals });
});

// Only an authorized approver (Owner/Approver or Admin) may record a
// decision. The decision is appended, never edited, giving an immutable
// audit trail alongside the global AuditLog entry.
const decide = asyncHandler(async (req, res) => {
  if (!APPROVAL_ROLES.includes(req.user.role)) {
    throw ApiError.forbidden('Only an Owner/Approver or Admin may approve or reject a sale proposal');
  }

  const approval = await Approval.findById(req.params.id).populate('saleProposal');
  if (!approval) throw ApiError.notFound('Approval request not found');
  if (approval.decision !== 'Pending') {
    throw ApiError.conflict(`This approval request has already been decided: '${approval.decision}'`);
  }

  const { decision, remarks } = req.body;
  if (!['Approved', 'Rejected'].includes(decision)) {
    throw ApiError.badRequest("Decision must be 'Approved' or 'Rejected'");
  }
  if (decision === 'Rejected' && !remarks?.trim()) {
    throw ApiError.badRequest('A reason is required when rejecting a proposal.');
  }

  approval.decision = decision;
  approval.decidedBy = req.user._id;
  approval.decidedByName = req.user.name;
  approval.decidedAt = new Date();
  approval.remarks = remarks;
  await approval.save();

  const proposal = await SaleProposal.findById(approval.saleProposal._id);

  // Phase 3 (Group Approval): a multi-item Owner-consolidated proposal
  // (proposal.items populated - see models/SaleProposal.js, Phase 1) has
  // no single `proposal.item` to look up an owner through at all; its
  // `owner` is already the snapshot taken at creation time (Decision 4),
  // so this path needs no Item lookup whatsoever. A legacy single-item
  // proposal is completely unchanged - same lookup as before.
  const isGroupProposal = Array.isArray(proposal.items) && proposal.items.length > 0;
  // notifyBoth (services/notificationService.js) reads owner.email/
  // owner.phone directly - a raw ObjectId has neither, so this must be a
  // populated Customer document here too, exactly like the legacy path
  // already provides via .populate('owner') below.
  const itemOwnerForEvent = isGroupProposal
    ? await Customer.findById(proposal.owner)
    : (await Item.findById(proposal.item).select('owner').populate('owner')).owner;

  let shouldRecheckStock = false;
  // Plural now - one or more items may need a stock recheck, never just
  // the single one a legacy proposal always had.
  let itemIdsForRecheck = [];

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // One Owner SaleProposal is one approval group (Decision/Rule 1.7):
      // every item in `entries` below is approved or rejected TOGETHER,
      // inside this one transaction - if anything fails partway through,
      // the whole decision rolls back and no item in the group ends up in
      // a different state than any other. For a legacy single-item
      // proposal, `entries` has exactly one entry and this is byte-for-byte
      // the same sequence of operations the pre-Phase-3 code already ran.
      const entries = isGroupProposal ? proposal.items : [{ item: proposal.item }];

      for (const entry of entries) {
        // Phase INV-C: read fresh, WITHIN the transaction, every time -
        // never reused across a reverseFifoAllocation call, which already
        // reads and saves its own fresh copy of this exact document.
        // Reusing a copy read before that call and then unconditionally
        // saving it afterward would silently overwrite the batch
        // restoration reverseFifoAllocation just committed (a real "lost
        // update" bug this phase specifically had to guard against).
        const item = await Item.findById(entry.item).session(session);
        // A Batch item's status is never flipped by proposal lifecycle
        // events at all (see saleProposalController's
        // itemStatusIsProposalDriven comment) - only a Serialized item
        // still has its status mutated on Approved/Rejected exactly as
        // before, independently for every item in the group.
        const statusIsProposalDriven = item.trackingType !== 'Batch';
        itemIdsForRecheck.push(item._id);

        if (decision === 'Approved') {
          if (statusIsProposalDriven) {
            const from = item.status;
            item.status = 'Approved';
            item.statusHistory.push({ from, to: 'Approved', changedBy: req.user._id, changedByName: req.user.name, remarks });
            await item.save({ session });
          }
        } else if (statusIsProposalDriven) {
          const from = item.status;
          item.status = 'Available for Sale';
          item.statusHistory.push({ from, to: 'Available for Sale', changedBy: req.user._id, changedByName: req.user.name, remarks: `Rejected: ${remarks || 'no remarks'}` });
          await item.save({ session });
          shouldRecheckStock = true;
        }
      }

      proposal.status = decision === 'Approved' ? 'Approved' : 'Rejected';

      if (decision === 'Rejected') {
        // Rejection restores exactly this proposal's own reserved
        // allocation - idempotent (a no-op for a Serialized-item
        // proposal, which never allocated anything) and never touches any
        // other proposal's allocation against the same item.
        // reverseFifoAllocation already groups its work by every distinct
        // item sharing this one saleProposal (confirmed - see its own
        // implementation), so this single call already correctly reverses
        // EVERY item in the group, not just one - called once here exactly
        // as the pre-Phase-3 code already did, needing no change at all.
        const { reversed } = await reverseFifoAllocation({
          session,
          saleProposalId: proposal._id,
          reason: `Rejected: ${remarks || 'no remarks'}`,
          actingUser: req.user,
        });
        if (reversed.length > 0) shouldRecheckStock = true;
      }
      await proposal.save({ session });

      await recordAudit({
        entityType: 'Approval',
        entityId: approval._id,
        action: 'DECIDE',
        user: req.user,
        toValue: { decision, remarks, itemCount: entries.length },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  // Lead-to-Stock Availability Alert trigger: stock genuinely returned to
  // the pool - outside the transaction, exactly like every other trigger
  // call site in this codebase. Never fires on the Approved branch, which
  // moves every item further away from availability. One call per item,
  // same as the single-item path already did for its one item.
  if (shouldRecheckStock) {
    for (const itemId of itemIdsForRecheck) {
      await stockMatchService.triggerStockRecheck(itemId);
    }
  }

  events.approvalDecision(proposal, itemOwnerForEvent).catch(() => {});

  res.json({ success: true, data: { approval, proposal } });
});

module.exports = { listPending, listAll, decide };
