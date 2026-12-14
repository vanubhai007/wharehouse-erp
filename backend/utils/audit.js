const AuditLog = require('../models/AuditLog');

// Phase D-1A: `session` is optional and backward-compatible - every one of
// this helper's existing (non-session) callers keeps working unmodified,
// since passing `session: undefined` to Model.create() is the same as
// omitting the option entirely. When a caller DOES pass a session (as the
// new Archive/Restore actions do), it is threaded through to
// AuditLog.create() itself, so the audit write genuinely participates in
// that same transaction rather than merely being *called* inside the
// transaction's callback (which, on its own, is not sufficient - see the
// Phase D-1A blueprint's finding that reverseCommission/reverseSettlement
// call this helper only AFTER their own transaction has already committed
// and ended, which this new session-threading explicitly avoids for the
// callers that opt into it).
//
// Uses the array form of Model.create() (`AuditLog.create([doc], {session})`
// then destructuring the single result) to match the exact existing
// repository convention already used for every other session-aware create
// in this codebase (e.g. agentCommissionRecoveryController's
// createRecoveryCaseInSession), rather than the single-object form Mongoose
// also supports.
async function recordAudit({ entityType, entityId, action, user, fromValue, toValue, remarks, session }) {
  const [log] = await AuditLog.create(
    [
      {
        entityType,
        entityId,
        action,
        performedBy: user && user._id,
        performedByName: user && user.name,
        performedByRole: user && user.role,
        fromValue,
        toValue,
        remarks,
      },
    ],
    { session }
  );
  return log;
}

module.exports = { recordAudit };
