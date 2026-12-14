const OwnerSettlementRecovery = require('../models/OwnerSettlementRecovery');
const Settlement = require('../models/Settlement');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');

// Shared creation core, reused both by the standalone HTTP endpoint below
// and by settlementController.reverseSettlement's transactional extension.
// Pure: just the duplicate-case guard + create - mirrors
// agentCommissionRecoveryController.createRecoveryCaseInSession exactly,
// kept as a separate function in a separate file so the two recovery
// systems never share code, per the explicit separation requirement.
async function createRecoveryCaseInSession(settlement, recoveryAmountDue, reason, user, session) {
  const existing = await OwnerSettlementRecovery.findOne({ settlement: settlement._id }).session(session || null);
  if (existing) throw ApiError.conflict('A recovery case already exists for this settlement.');

  const created = await OwnerSettlementRecovery.create(
    [
      {
        settlement: settlement._id,
        owner: settlement.owner,
        recoveryAmountDue,
        reason,
        createdBy: user._id,
      },
    ],
    { session }
  );
  const recovery = created[0];

  await recordAudit({
    entityType: 'OwnerSettlementRecovery',
    entityId: recovery._id,
    action: 'CREATE',
    user,
    toValue: { settlement: settlement._id, recoveryAmountDue, reason },
    remarks: reason,
  });
  return recovery;
}

// Manual/backfill endpoint - mirrors the Agent Commission Recovery
// equivalent. The normal path is reverseSettlement's automatic
// transactional creation; this exists for a settlement reversed before
// this feature existed, or whose automatic case creation needs re-checking.
const createRecoveryCase = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to create a recovery case.');
  const recoveryAmountDue = req.body.recoveryAmountDue;
  if (!(recoveryAmountDue > 0)) throw ApiError.badRequest('recoveryAmountDue must be greater than 0.');

  const settlement = await Settlement.findById(req.body.settlement);
  if (!settlement) throw ApiError.badRequest('Invalid settlement reference');
  if (settlement.status !== 'Reversed') {
    throw ApiError.conflict(`A recovery case can only be created for a Reversed settlement (current status: '${settlement.status}').`);
  }
  if (recoveryAmountDue > settlement.ownerPayable) {
    throw ApiError.badRequest(`recoveryAmountDue cannot exceed the original owner payable amount (${settlement.ownerPayable}).`);
  }

  const recovery = await createRecoveryCaseInSession(settlement, recoveryAmountDue, reason, req.user, null);
  res.status(201).json({ success: true, data: recovery });
});

// Receipts are append-only - never edited or deleted, only added. Rejects
// zero/negative amounts and rejects any receipt that would push the
// running total past recoveryAmountDue (over-recovery is never allowed).
const addReceipt = asyncHandler(async (req, res) => {
  const amount = req.body.amount;
  if (!(amount > 0)) throw ApiError.badRequest('amount must be greater than 0.');

  const recovery = await OwnerSettlementRecovery.findById(req.params.id);
  if (!recovery) throw ApiError.notFound('Recovery case not found');
  if (['Cancelled', 'WrittenOff'].includes(recovery.status)) {
    throw ApiError.conflict(`Cannot record a receipt on a '${recovery.status}' recovery case.`);
  }

  const outstanding = Math.round((recovery.recoveryAmountDue - recovery.recoveredAmount) * 100) / 100;
  if (amount > outstanding) {
    throw ApiError.badRequest(`This receipt (${amount}) would exceed the outstanding amount (${outstanding}).`);
  }

  recovery.receipts.push({ amount, paymentReference: req.body.paymentReference, notes: req.body.notes, recordedBy: req.user._id });
  recovery.recoveredAmount = Math.round((recovery.recoveredAmount + amount) * 100) / 100;
  recovery.status = recovery.recoveredAmount >= recovery.recoveryAmountDue ? 'FullyRecovered' : 'PartiallyRecovered';
  await recovery.save();

  await recordAudit({
    entityType: 'OwnerSettlementRecovery',
    entityId: recovery._id,
    action: 'RECEIPT',
    user: req.user,
    toValue: { amount, recoveredAmount: recovery.recoveredAmount, status: recovery.status },
  });
  res.status(201).json({ success: true, data: recovery });
});

// Shared Cancel/Write-off core - two distinct terminal statuses, never
// conflated, both requiring a mandatory reason and both Admin-only.
async function terminateRecovery(req, { targetStatus, reasonField, byField, atField, action }) {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest(`A reason is required to ${action === 'CANCEL' ? 'cancel' : 'write off'} a recovery case.`);

  const recovery = await OwnerSettlementRecovery.findById(req.params.id);
  if (!recovery) throw ApiError.notFound('Recovery case not found');
  if (['Cancelled', 'WrittenOff', 'FullyRecovered'].includes(recovery.status)) {
    throw ApiError.conflict(`This recovery case is already '${recovery.status}'.`);
  }

  recovery.status = targetStatus;
  recovery[reasonField] = reason;
  recovery[byField] = req.user._id;
  recovery[atField] = new Date();
  await recovery.save();

  await recordAudit({
    entityType: 'OwnerSettlementRecovery',
    entityId: recovery._id,
    action,
    user: req.user,
    toValue: { status: targetStatus, reason },
    remarks: reason,
  });
  return recovery;
}

const cancelRecovery = asyncHandler(async (req, res) => {
  const recovery = await terminateRecovery(req, { targetStatus: 'Cancelled', reasonField: 'cancelledReason', byField: 'cancelledBy', atField: 'cancelledAt', action: 'CANCEL' });
  res.json({ success: true, data: recovery });
});

const writeOffRecovery = asyncHandler(async (req, res) => {
  const recovery = await terminateRecovery(req, { targetStatus: 'WrittenOff', reasonField: 'writtenOffReason', byField: 'writtenOffBy', atField: 'writtenOffAt', action: 'WRITE_OFF' });
  res.json({ success: true, data: recovery });
});

const listRecoveries = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.owner) filter.owner = req.query.owner;
  if (req.query.status) filter.status = req.query.status;
  const recoveries = await OwnerSettlementRecovery.find(filter)
    .populate('owner', 'customerId name businessName')
    .populate('settlement', 'ownerPayable status')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: recoveries });
});

const getRecovery = asyncHandler(async (req, res) => {
  const recovery = await OwnerSettlementRecovery.findById(req.params.id)
    .populate('owner', 'customerId name businessName')
    .populate('settlement');
  if (!recovery) throw ApiError.notFound('Recovery case not found');
  res.json({ success: true, data: recovery });
});

module.exports = {
  createRecoveryCase,
  createRecoveryCaseInSession,
  addReceipt,
  cancelRecovery,
  writeOffRecovery,
  listRecoveries,
  getRecovery,
};
