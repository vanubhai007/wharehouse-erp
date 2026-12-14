const mongoose = require('mongoose');
const SalesAgent = require('../models/SalesAgent');
const User = require('../models/User');
const AgentCommission = require('../models/AgentCommission');
const AgentCommissionRecovery = require('../models/AgentCommissionRecovery');
const Customer = require('../models/Customer');
const Invoice = require('../models/Invoice');
const Item = require('../models/Item');
const SalesInquiry = require('../models/SalesInquiry');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { generateId } = require('../utils/idGenerator');
const { getPagination, buildPaginatedResult } = require('../utils/paginate');
const { searchRegex } = require('../utils/searchRegex');
const { ROLES } = require('../config/constants');
const { assertNoDependents } = require('../utils/dependencyGuard');

// Admin can always set commission; a non-Admin staff member may only do so
// if explicitly granted via User.canManageCommissions - never automatically
// by role alone. A Sales Agent can never set their own (or any) commission
// rate, under any circumstance - this is an absolute rule, not merely the
// default, so it does not depend on canManageCommissions ever being unset
// for that role.
function canSetCommission(user) {
  if (user.role === ROLES.SALES_AGENT) return false;
  return user.role === ROLES.ADMIN || user.canManageCommissions === true;
}

const listAgents = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  // See customerController.listCustomers for why {$ne: true} is used
  // instead of a literal `false` match.
  const filter = { isArchived: { $ne: true } };
  if (req.query.includeArchived === 'true') delete filter.isArchived;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
  if (req.query.search) {
    const term = searchRegex(req.query.search);
    filter.$or = [{ name: term }, { phone: term }, { email: term }, { agentId: term }];
  }
  const [items, total] = await Promise.all([
    SalesAgent.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    SalesAgent.countDocuments(filter),
  ]);
  res.json({ success: true, ...buildPaginatedResult(items, total, page, limit) });
});

const getAgent = asyncHandler(async (req, res) => {
  const agent = await SalesAgent.findById(req.params.id);
  if (!agent) throw ApiError.notFound('Sales Agent not found');
  // Phase Y: the Login ID is the linked User's agentId (always identical to
  // SalesAgent.agentId, set once at creation and never editable - see
  // updateAgent below), surfaced here read-only so the Admin profile view can
  // label it "Permanent". mustChangePassword/lastLoginAt live only on User,
  // never on SalesAgent, and are included so "View account status" (Phase Y
  // requirement) can show whether a forced password change is pending and
  // when the agent last logged in - never the password hash itself.
  const linkedUser = await User.findById(agent.user).select('agentId mustChangePassword lastLoginAt').lean();
  res.json({
    success: true,
    data: {
      ...agent.toObject(),
      loginId: linkedUser ? linkedUser.agentId : undefined,
      mustChangePassword: linkedUser ? linkedUser.mustChangePassword : undefined,
      lastLoginAt: linkedUser ? linkedUser.lastLoginAt : undefined,
    },
  });
});

// Creates the SalesAgent record AND its linked login User account together.
// A half-created agent (record without a working login, or vice versa) would
// be a real data-integrity bug, so this uses a transaction - the same
// pattern already established for Payment/BuyerAdvanceLedgerEntry writes.
const createAgent = asyncHandler(async (req, res) => {
  const { name, phone, email, password, commissionPercent } = req.body;
  const agentId = await generateId('AGT-', 'salesAgent');

  const session = await mongoose.startSession();
  let agent;
  try {
    await session.withTransaction(async () => {
      const userDocs = await User.create(
        [{ name, email, agentId, password, role: ROLES.SALES_AGENT, phone, createdBy: req.user._id }],
        { session }
      );
      const user = userDocs[0];
      const agentDocs = await SalesAgent.create(
        [{ agentId, name, phone, email, commissionPercent, user: user._id, createdBy: req.user._id }],
        { session }
      );
      agent = agentDocs[0];
    });
  } finally {
    await session.endSession();
  }

  await recordAudit({ entityType: 'SalesAgent', entityId: agent._id, action: 'CREATE', user: req.user, toValue: { agentId, commissionPercent } });
  res.status(201).json({ success: true, data: agent });
});

// Name/phone/email/address/isActive only - commission is changed exclusively
// via updateCommission below, which carries its own, separately-grantable
// permission check. agentId (the permanent Login ID) and password are never
// read from req.body here at all, so neither can ever be changed through
// this endpoint, even by a direct API request that includes them.
//
// Phase Y: name/phone/email/isActive are mirrored onto the linked User
// record (inside the same transaction used elsewhere in this file) so the
// two documents - created in sync by createAgent above - never silently
// diverge after an edit. isActive is mirrored for a more important reason:
// it is User.isActive, not SalesAgent.isActive, that middleware/auth.js's
// `protect` actually checks on every request - before this fix,
// deactivating a Sales Agent here only changed a cosmetic status field and
// never actually blocked their login. address exists only on SalesAgent
// (a business-contact field a login account has no need for).
const updateAgent = asyncHandler(async (req, res) => {
  const { name, phone, email, address, isActive } = req.body;
  const session = await mongoose.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const agent = await SalesAgent.findById(req.params.id).session(session);
      if (!agent) throw ApiError.notFound('Sales Agent not found');
      const before = { name: agent.name, phone: agent.phone, email: agent.email, address: agent.address, isActive: agent.isActive };

      const user = await User.findById(agent.user).session(session);
      if (name !== undefined) {
        agent.name = name;
        if (user) user.name = name;
      }
      if (phone !== undefined) {
        agent.phone = phone;
        if (user) user.phone = phone;
      }
      if (email !== undefined) {
        agent.email = email;
        if (user) user.email = email;
      }
      if (address !== undefined) agent.address = address;
      if (isActive !== undefined) {
        agent.isActive = isActive;
        if (user) user.isActive = isActive;
      }
      agent.updatedBy = req.user._id;
      await agent.save({ session });
      if (user) await user.save({ session });

      await recordAudit({
        entityType: 'SalesAgent',
        entityId: agent._id,
        action: 'UPDATE',
        user: req.user,
        fromValue: before,
        toValue: { name: agent.name, phone: agent.phone, email: agent.email, address: agent.address, isActive: agent.isActive },
        session,
      });
      updated = agent;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: updated });
});

// Phase Y: Admin-only password set/reset for a Sales Agent's login account -
// the exact same pattern as userController.resetUserPassword (plaintext
// password set once here, hashed by User's own pre('save') hook; forceChange
// always overwrites mustChangePassword outright). Reusing that pattern
// rather than inventing a new one, as required. Setting user.password
// automatically invalidates every token issued before it (see
// passwordFingerprint.js's pwv mechanism, checked on every request by
// middleware/auth.js's protect) - no separate session-invalidation step is
// needed. Never logs the password or its hash: recordAudit only ever
// receives { forceChange }.
const resetAgentPassword = asyncHandler(async (req, res) => {
  const agent = await SalesAgent.findById(req.params.id);
  if (!agent) throw ApiError.notFound('Sales Agent not found');
  const { password, forceChange } = req.body;
  if (!password || password.length < 8) {
    throw ApiError.badRequest('Password must be at least 8 characters');
  }
  const user = await User.findById(agent.user);
  if (!user) throw ApiError.notFound('This agent has no linked login account');
  user.password = password;
  user.mustChangePassword = forceChange === true;
  await user.save();
  await recordAudit({
    entityType: 'SalesAgent',
    entityId: agent._id,
    action: 'ADMIN_PASSWORD_RESET',
    user: req.user,
    toValue: { forceChange: user.mustChangePassword },
  });
  res.json({ success: true, message: 'Password updated', data: { mustChangePassword: user.mustChangePassword } });
});

// Separate endpoint so commission changes can be delegated to specific staff
// (User.canManageCommissions) without granting them the rest of Sales Agent
// management. Every change is audit-logged with who made it and when,
// and - because this never touches past SaleProposal/Invoice snapshots -
// never alters a commission already earned under the old rate.
const updateCommission = asyncHandler(async (req, res) => {
  if (!canSetCommission(req.user)) {
    throw ApiError.forbidden('You are not permitted to set commission rates. Ask an Admin to grant this permission.');
  }
  const agent = await SalesAgent.findById(req.params.id);
  if (!agent) throw ApiError.notFound('Sales Agent not found');

  const before = agent.commissionPercent;
  agent.commissionPercent = req.body.commissionPercent;
  agent.updatedBy = req.user._id;
  await agent.save();

  await recordAudit({
    entityType: 'SalesAgent',
    entityId: agent._id,
    action: 'COMMISSION_RATE_CHANGE',
    user: req.user,
    fromValue: before,
    toValue: agent.commissionPercent,
  });
  res.json({ success: true, data: agent });
});

const archiveAgent = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to archive this record.');

  const session = await mongoose.startSession();
  let archived;
  try {
    await session.withTransaction(async () => {
      const agent = await SalesAgent.findById(req.params.id).session(session);
      if (!agent) throw ApiError.notFound('Sales Agent not found');
      if (agent.isArchived) throw ApiError.conflict('This record is already archived.');

      agent.isArchived = true;
      agent.archivedAt = new Date();
      agent.archivedBy = req.user._id;
      agent.archiveReason = reason;
      await agent.save({ session });

      await recordAudit({
        entityType: 'SalesAgent',
        entityId: agent._id,
        action: 'ARCHIVE',
        user: req.user,
        remarks: reason,
        session,
      });
      archived = agent;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: archived });
});

const restoreAgent = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to restore this record.');

  const session = await mongoose.startSession();
  let restored;
  try {
    await session.withTransaction(async () => {
      const agent = await SalesAgent.findById(req.params.id).session(session);
      if (!agent) throw ApiError.notFound('Sales Agent not found');
      if (!agent.isArchived) throw ApiError.conflict('This record is not archived.');

      agent.isArchived = false;
      agent.restoredAt = new Date();
      agent.restoredBy = req.user._id;
      agent.restoreReason = reason;
      await agent.save({ session });

      await recordAudit({
        entityType: 'SalesAgent',
        entityId: agent._id,
        action: 'RESTORE',
        user: req.user,
        remarks: reason,
        session,
      });
      restored = agent;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: restored });
});

// Final Change Phase, Change 4: permanently deletes a Sales Agent only
// when nothing anywhere references it - archiveAgent/restoreAgent are left
// completely intact for every record that has any history. The linked
// User login account is deleted together with it, in the same transaction
// - that account has no purpose or meaning without its SalesAgent profile
// (the reverse of a "dependent that would be orphaned": here the User is
// the thing that would become an orphan if left behind).
const deleteAgent = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this record.');

  const agent = await SalesAgent.findById(req.params.id);
  if (!agent) throw ApiError.notFound('Sales Agent not found');

  await assertNoDependents(agent._id, [
    { model: AgentCommission, field: 'agent', label: 'commission record(s) for this agent' },
    { model: AgentCommissionRecovery, field: 'agent', label: 'commission recovery case(s) for this agent' },
    { model: Customer, field: 'salesAgent', label: 'customer(s) linked to this agent' },
    { model: Invoice, field: 'salesAgent', label: 'invoice(s) linked to this agent' },
    { model: Item, field: 'salesAgent', label: 'item(s) linked to this agent' },
    { model: SalesInquiry, field: 'salesAgent', label: 'sales inquiry(ies) linked to this agent' },
  ], { entityLabel: 'sales agent' });

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await User.deleteOne({ _id: agent.user }).session(session);
      await agent.deleteOne({ session });
      await recordAudit({ entityType: 'SalesAgent', entityId: agent._id, action: 'DELETE', user: req.user, remarks: reason, toValue: { agentId: agent.agentId, name: agent.name }, session });
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, message: 'Sales Agent deleted' });
});

module.exports = { listAgents, getAgent, createAgent, updateAgent, updateCommission, resetAgentPassword, archiveAgent, restoreAgent, deleteAgent };
