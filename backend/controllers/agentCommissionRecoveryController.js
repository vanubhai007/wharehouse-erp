const AgentCommissionRecovery = require('../models/AgentCommissionRecovery');
const AgentCommission = require('../models/AgentCommission');
const SalesAgent = require('../models/SalesAgent');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');

// Shared creation core, reused both by the standalone HTTP endpoint below
// and by agentCommissionController.reverseCommission's transactional
// extension. Pure: just the duplicate-case guard + create, no business
// rule about what the commission's status should be - callers decide that
// themselves, since the two call sites need different preconditions (the
// standalone endpoint requires the commission to already be Reversed; the
// reversal flow calls this while the commission is still Paid, about to
// become Reversed in the same transaction).
async function createRecoveryCaseInSession(commission, recoveryAmountDue, reason, user, session) {
  const existing = await AgentCommissionRecovery.findOne({ agentCommission: commission._id }).session(session || null);
  if (existing) throw ApiError.conflict('A recovery case already exists for this commission.');

  const created = await AgentCommissionRecovery.create(
    [
      {
        agentCommission: commission._id,
        agent: commission.agent,
        recoveryAmountDue,
        reason,
        createdBy: user._id,
      },
    ],
    { session }
  );
  const recovery = created[0];

  await recordAudit({
    entityType: 'AgentCommissionRecovery',
    entityId: recovery._id,
    action: 'CREATE',
    user,
    toValue: { agentCommission: commission._id, recoveryAmountDue, reason },
    remarks: reason,
  });
  return recovery;
}

// Manual/backfill endpoint - mirrors agentCommissionController.createCommission's
// own manual/backfill relationship to its automatic invoice-hook equivalent.
// The normal path is reverseCommission's automatic transactional creation;
// this exists for a commission that was reversed before this feature
// existed, or whose automatic case creation needs re-checking.
const createRecoveryCase = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to create a recovery case.');
  const recoveryAmountDue = req.body.recoveryAmountDue;
  if (!(recoveryAmountDue > 0)) throw ApiError.badRequest('recoveryAmountDue must be greater than 0.');

  const commission = await AgentCommission.findById(req.body.agentCommission);
  if (!commission) throw ApiError.badRequest('Invalid agent commission reference');
  if (commission.status !== 'Reversed') {
    throw ApiError.conflict(`A recovery case can only be created for a Reversed commission (current status: '${commission.status}').`);
  }
  if (recoveryAmountDue > commission.commissionAmount) {
    throw ApiError.badRequest(`recoveryAmountDue cannot exceed the original commission amount (${commission.commissionAmount}).`);
  }

  const recovery = await createRecoveryCaseInSession(commission, recoveryAmountDue, reason, req.user, null);
  res.status(201).json({ success: true, data: recovery });
});

// Receipts are append-only - never edited or deleted, only added. Rejects
// zero/negative amounts and rejects any receipt that would push the
// running total past recoveryAmountDue (over-recovery is never allowed).
const addReceipt = asyncHandler(async (req, res) => {
  const amount = req.body.amount;
  if (!(amount > 0)) throw ApiError.badRequest('amount must be greater than 0.');

  const recovery = await AgentCommissionRecovery.findById(req.params.id);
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
    entityType: 'AgentCommissionRecovery',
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

  const recovery = await AgentCommissionRecovery.findById(req.params.id);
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
    entityType: 'AgentCommissionRecovery',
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
  if (req.query.agent) filter.agent = req.query.agent;
  if (req.query.status) filter.status = req.query.status;
  const recoveries = await AgentCommissionRecovery.find(filter)
    .populate('agent', 'agentId name')
    .populate('agentCommission', 'commissionAmount status')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: recoveries });
});

const getRecovery = asyncHandler(async (req, res) => {
  const recovery = await AgentCommissionRecovery.findById(req.params.id)
    .populate('agent', 'agentId name')
    .populate('agentCommission');
  if (!recovery) throw ApiError.notFound('Recovery case not found');
  res.json({ success: true, data: recovery });
});

// Sales Agent's own recovery cases only. Ownership is resolved strictly
// server-side from the authenticated user, never from a client-supplied
// id - identical pattern to agentPortalController.requireOwnAgent().
const listMine = asyncHandler(async (req, res) => {
  const agent = await SalesAgent.findOne({ user: req.user._id });
  if (!agent) throw ApiError.notFound('No Sales Agent profile is linked to this account.');
  // Phase C-1: populated (previously a bare ObjectId) so the Agent Portal's
  // own Recovery page can show the original commission amount, matching
  // listRecoveries' own Admin/Accounts-facing populate exactly.
  const recoveries = await AgentCommissionRecovery.find({ agent: agent._id })
    .populate('agentCommission', 'commissionAmount status')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: recoveries });
});

module.exports = {
  createRecoveryCase,
  createRecoveryCaseInSession,
  addReceipt,
  cancelRecovery,
  writeOffRecovery,
  listRecoveries,
  getRecovery,
  listMine,
};
