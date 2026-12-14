const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const OwnerSpaceRecord = require('../models/OwnerSpaceRecord');
const OwnerRentPayment = require('../models/OwnerRentPayment');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { calculateOwnerRentAccrual } = require('../services/ownerRentService');

// Owner Space Rent Management, Phase 1a. This entire module is an
// independent billing subsystem - it never reads or writes Item,
// Item.locationHistory, SaleProposal stock state, or anything
// rentalService.js/costService.js already compute. An Owner's "current"
// occupied space/rate is always DERIVED from OwnerSpaceRecord history
// (latest effectiveDate), never cached - see that model's own comment.

async function findOwnerOr404(ownerId) {
  const owner = await Customer.findById(ownerId);
  if (!owner) throw ApiError.notFound('Owner (Customer) not found');
  return owner;
}

async function getCurrentSpaceRecord(ownerId, session) {
  let query = OwnerSpaceRecord.findOne({ owner: ownerId }).sort({ effectiveDate: -1, createdAt: -1 });
  if (session) query = query.session(session);
  return query;
}

// Registers the Owner's very first Total Occupied Space (at Owner
// registration) OR records a later manual Space Update - the same
// endpoint handles both, auto-detected by whether any record already
// exists for this owner. Always uses the manually entered TOTAL occupied
// space - never computed, estimated, or derived from sold quantities.
const createSpaceRecord = asyncHandler(async (req, res) => {
  const owner = await findOwnerOr404(req.params.ownerId);

  const occupiedSpaceSqFt = Number(req.body.occupiedSpaceSqFt);
  const ratePerSqFtPerMonth = Number(req.body.ratePerSqFtPerMonth);
  const effectiveDate = req.body.effectiveDate ? new Date(req.body.effectiveDate) : new Date();
  const reason = req.body.reason?.trim();

  if (!Number.isFinite(occupiedSpaceSqFt) || occupiedSpaceSqFt < 0) {
    throw ApiError.badRequest('occupiedSpaceSqFt must be a number >= 0');
  }
  if (!Number.isFinite(ratePerSqFtPerMonth) || ratePerSqFtPerMonth < 0) {
    throw ApiError.badRequest('ratePerSqFtPerMonth must be a number >= 0');
  }
  if (!reason) throw ApiError.badRequest('A reason is required for this space record.');

  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      const previous = await getCurrentSpaceRecord(owner._id, session);

      // History must stay in non-decreasing effectiveDate order - this is
      // the invariant ownerRentService's accrual walk (each record's
      // window ends where the next one's effectiveDate begins) depends on.
      // A correction to an already-recorded period is a business decision
      // outside this endpoint's scope, not something silently allowed here.
      if (previous && effectiveDate < previous.effectiveDate) {
        throw ApiError.conflict(
          `The new effective date (${effectiveDate.toISOString().slice(0, 10)}) cannot be earlier than the most recent space record's effective date (${previous.effectiveDate.toISOString().slice(0, 10)}).`
        );
      }

      const [record] = await OwnerSpaceRecord.create(
        [
          {
            owner: owner._id,
            occupiedSpaceSqFt,
            ratePerSqFtPerMonth,
            effectiveDate,
            previousOccupiedSpaceSqFt: previous ? previous.occupiedSpaceSqFt : undefined,
            previousRatePerSqFtPerMonth: previous ? previous.ratePerSqFtPerMonth : undefined,
            reason,
            isInitial: !previous,
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      created = record;

      // A confirmed Space Update is exactly what resolves a pending flag -
      // only meaningful to clear when this was NOT the very first record
      // (the initial registration record has nothing pending to clear).
      if (previous && owner.spaceUpdatePending) {
        owner.spaceUpdatePending = false;
        owner.spaceUpdatePendingSince = undefined;
        owner.spaceUpdatePendingReason = undefined;
        await owner.save({ session });
      }

      await recordAudit({
        entityType: 'OwnerSpaceRecord',
        entityId: record._id,
        action: previous ? 'UPDATE' : 'CREATE',
        user: req.user,
        remarks: reason,
        toValue: { owner: String(owner._id), occupiedSpaceSqFt, ratePerSqFtPerMonth, effectiveDate },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  res.status(201).json({ success: true, data: created });
});

// Full append-only history (newest first) plus the derived "current" value
// (the same record as history[0], surfaced separately for convenience).
const listSpaceHistory = asyncHandler(async (req, res) => {
  const owner = await findOwnerOr404(req.params.ownerId);
  const history = await OwnerSpaceRecord.find({ owner: owner._id }).sort({ effectiveDate: -1, createdAt: -1 });
  res.json({ success: true, data: { current: history[0] || null, history } });
});

// Owner Rent Ledger: Daily Rent Accrual (derived live, never stored),
// Rent Received (sum of Active OwnerRentPayment in range), Pending
// (accrued - received), Opening/Closing Balance for the requested range.
// Owner Rent Payments are entirely separate from Buyer Payments
// (models/Payment.js) and Owner Settlements (models/Settlement.js) - none
// of those collections are read here.
const getLedgerSummary = asyncHandler(async (req, res) => {
  const owner = await findOwnerOr404(req.params.ownerId);

  const from = req.query.from ? new Date(req.query.from) : new Date(0);
  const to = req.query.to ? new Date(req.query.to) : new Date();
  if (to <= from) throw ApiError.badRequest('`to` must be after `from`.');

  const records = await OwnerSpaceRecord.find({ owner: owner._id }).sort({ effectiveDate: 1 });
  const settings = await Settings.getSettings();
  const flatDaysPerMonth = settings?.rentalDaysPerMonth || 0;

  const accruedInRange = calculateOwnerRentAccrual(records, from, to, flatDaysPerMonth);
  const accruedBeforeRange = calculateOwnerRentAccrual(records, new Date(0), from, flatDaysPerMonth);

  const [receivedInRangeAgg, receivedBeforeRangeAgg] = await Promise.all([
    OwnerRentPayment.aggregate([
      { $match: { owner: owner._id, status: 'Active', date: { $gte: from, $lt: to } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    OwnerRentPayment.aggregate([
      { $match: { owner: owner._id, status: 'Active', date: { $lt: from } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
  ]);
  const receivedInRange = receivedInRangeAgg[0]?.total || 0;
  const receivedBeforeRange = receivedBeforeRangeAgg[0]?.total || 0;

  const openingBalance = Math.round((accruedBeforeRange.amount - receivedBeforeRange) * 100) / 100;
  const closingBalance = Math.round((openingBalance + accruedInRange.amount - receivedInRange) * 100) / 100;

  res.json({
    success: true,
    data: {
      from,
      to,
      accrued: accruedInRange.amount,
      accrualBreakdown: accruedInRange.breakdown,
      received: receivedInRange,
      pending: Math.max(closingBalance, 0),
      openingBalance,
      closingBalance,
    },
  });
});

const createRentPayment = asyncHandler(async (req, res) => {
  const owner = await findOwnerOr404(req.params.ownerId);

  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw ApiError.badRequest('amount must be a number > 0');

  const payment = await OwnerRentPayment.create({
    owner: owner._id,
    amount,
    date: req.body.date || new Date(),
    mode: req.body.mode,
    referenceNumber: req.body.referenceNumber,
    notes: req.body.notes,
    recordedBy: req.user._id,
  });
  await recordAudit({ entityType: 'OwnerRentPayment', entityId: payment._id, action: 'CREATE', user: req.user, toValue: { owner: String(owner._id), amount } });
  res.status(201).json({ success: true, data: payment });
});

const listRentPayments = asyncHandler(async (req, res) => {
  const owner = await findOwnerOr404(req.params.ownerId);
  const payments = await OwnerRentPayment.find({ owner: owner._id }).sort({ date: -1 });
  res.json({ success: true, data: payments });
});

const voidRentPayment = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to void this rent payment.');

  const payment = await OwnerRentPayment.findOne({ _id: req.params.paymentId, owner: req.params.ownerId });
  if (!payment) throw ApiError.notFound('Owner rent payment not found');
  if (payment.status === 'Void') throw ApiError.conflict('This payment is already void.');

  payment.status = 'Void';
  payment.voidReason = reason;
  payment.voidedBy = req.user._id;
  payment.voidedAt = new Date();
  await payment.save();
  await recordAudit({ entityType: 'OwnerRentPayment', entityId: payment._id, action: 'VOID', user: req.user, remarks: reason });
  res.json({ success: true, data: payment });
});

// Cross-owner list of every Customer with an unresolved Space Update Pending
// flag - the same live-computed "pending task" convention already used by
// the Dashboard (pendingApprovals, pendingRefurbishmentJobs), not a new
// persisted notification queue.
const listPendingSpaceUpdates = asyncHandler(async (req, res) => {
  const owners = await Customer.find({ spaceUpdatePending: true }).select('customerId name businessName spaceUpdatePendingSince spaceUpdatePendingReason').sort({ spaceUpdatePendingSince: 1 });
  res.json({ success: true, data: owners });
});

module.exports = {
  createSpaceRecord,
  listSpaceHistory,
  getLedgerSummary,
  createRentPayment,
  listRentPayments,
  voidRentPayment,
  listPendingSpaceUpdates,
};
