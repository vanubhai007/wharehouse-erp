const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { getPagination, buildPaginatedResult } = require('../utils/paginate');
const { searchRegex } = require('../utils/searchRegex');
const { ALL_ROLES, ROLES } = require('../config/constants');

const SALES_AGENT_MANAGED_ELSEWHERE =
  "Sales Agent accounts are created and managed exclusively through the Sales Agents module (POST /api/sales-agents), not here.";

// Phase H: an Admin may freely deactivate or role-change any OTHER user, but
// never the one currently-sole active Admin - checked generally (not just
// for self) as defense in depth, even though under the self-guards below
// the only account that can ever actually BE the sole active Admin while
// also being reachable by this Admin-only, protect-gated route is the
// caller themselves (any other admin targeted here is, by definition,
// a second active Admin, so removing their Admin status still leaves one).
async function assertLastActiveAdminSafe(targetUser, { deactivating = false, newRole } = {}) {
  if (targetUser.role !== ROLES.ADMIN || !targetUser.isActive) return;
  const losingAdminStatus = deactivating || (newRole !== undefined && newRole !== ROLES.ADMIN);
  if (!losingAdminStatus) return;
  const activeAdminCount = await User.countDocuments({ role: ROLES.ADMIN, isActive: true });
  if (activeAdminCount <= 1) {
    throw ApiError.badRequest('This is the last active Admin account - it cannot be deactivated or have its role changed.');
  }
}

const listUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
  if (req.query.search) {
    const term = searchRegex(req.query.search);
    filter.$or = [
      { name: term },
      { email: term },
    ];
  }
  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);
  res.json({ success: true, ...buildPaginatedResult(items, total, page, limit) });
});

const createUser = asyncHandler(async (req, res) => {
  const { name, email, password, role, phone } = req.body;
  if (role === ROLES.SALES_AGENT) throw ApiError.badRequest(SALES_AGENT_MANAGED_ELSEWHERE);
  const user = await User.create({ name, email, password, role, phone, createdBy: req.user._id });
  await recordAudit({ entityType: 'User', entityId: user._id, action: 'CREATE', user: req.user, toValue: { role } });
  res.status(201).json({ success: true, data: user.toSafeJSON() });
});

const getUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');
  res.json({ success: true, data: user });
});

const updateUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');

  const before = { role: user.role, isActive: user.isActive, canManageCommissions: user.canManageCommissions };
  const { name, role, phone, isActive, canManageCommissions } = req.body;
  const isSelf = String(user._id) === String(req.user._id);

  // Phase H: checked first, and regardless of who the target is, so the
  // most severe applicable message (a real lockout risk) always wins over
  // the plainer self-restriction messages below when both would otherwise
  // apply - see assertLastActiveAdminSafe's own comment on why, under the
  // self-guards below, the only account that can ever actually BE the sole
  // active Admin while still being reachable here is the caller themselves.
  await assertLastActiveAdminSafe(user, { deactivating: isActive === false, newRole: role });
  // Phase D-2: mirrors deactivateUser's existing self-modification guard
  // below, extended to role changes - an Admin can manage every other
  // user's role freely, but never their own, closing the gap found during
  // the D-2 investigation (this route had no such guard before).
  if (role !== undefined && role !== user.role && isSelf) {
    throw ApiError.badRequest('You cannot change your own role.');
  }
  // Phase H: closes the gap that deactivateUser's dedicated endpoint
  // already guarded against, but this generic PUT never did - an Admin
  // could previously deactivate their own account through this route alone.
  if (isActive === false && isSelf) {
    throw ApiError.badRequest('You cannot deactivate your own account.');
  }
  // Phase H: Sales Agent accounts are managed exclusively through
  // /api/sales-agents - blocks setting the role TO Sales Agent, and
  // changing it AWAY FROM Sales Agent (either would desynchronize the
  // required 1:1 User/SalesAgent link that module maintains).
  if (role !== undefined && role !== user.role && (role === ROLES.SALES_AGENT || user.role === ROLES.SALES_AGENT)) {
    throw ApiError.badRequest(SALES_AGENT_MANAGED_ELSEWHERE);
  }

  if (name !== undefined) user.name = name;
  if (role !== undefined) user.role = role;
  if (phone !== undefined) user.phone = phone;
  if (isActive !== undefined) user.isActive = isActive;
  // Never granted automatically - only ever set here, by an Admin, for a
  // specific staff member (this route is already Admin-only).
  if (canManageCommissions !== undefined) user.canManageCommissions = canManageCommissions;
  await user.save();

  await recordAudit({
    entityType: 'User',
    entityId: user._id,
    action: 'UPDATE',
    user: req.user,
    fromValue: before,
    toValue: { role: user.role, isActive: user.isActive, canManageCommissions: user.canManageCommissions },
  });
  res.json({ success: true, data: user.toSafeJSON() });
});

// Admin-initiated password reset (no email flow) - sets a temporary
// password, and optionally (Phase H) flags it so the user must choose
// their own password before doing anything else. forceChange always
// overwrites the flag outright (true or false), never merges with any
// prior state, so each reset's own choice is exactly what takes effect.
const resetUserPassword = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');
  const { password, forceChange } = req.body;
  if (!password || password.length < 8) {
    throw ApiError.badRequest('Password must be at least 8 characters');
  }
  user.password = password;
  user.mustChangePassword = forceChange === true;
  await user.save();
  await recordAudit({ entityType: 'User', entityId: user._id, action: 'ADMIN_PASSWORD_RESET', user: req.user, toValue: { forceChange: user.mustChangePassword } });
  res.json({ success: true, message: 'Password updated', data: { mustChangePassword: user.mustChangePassword } });
});

const deactivateUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');
  // Phase H: checked first - see the identical ordering/reasoning comment
  // in updateUser above.
  await assertLastActiveAdminSafe(user, { deactivating: true });
  if (String(user._id) === String(req.user._id)) {
    throw ApiError.badRequest('You cannot deactivate your own account');
  }
  user.isActive = false;
  await user.save();
  await recordAudit({ entityType: 'User', entityId: user._id, action: 'DEACTIVATE', user: req.user });
  res.json({ success: true, message: 'User deactivated' });
});

// Public sign-ups: an Admin approves (choosing the role) or rejects them.
// Only verified accounts awaiting a decision (or previously rejected) qualify.
async function findPublicSignup(id) {
  const user = await User.findById(id);
  if (!user) throw ApiError.notFound('User not found');
  if (user.signupSource !== 'public' || !['pending', 'rejected'].includes(user.approvalStatus)) {
    throw ApiError.badRequest('This account is not awaiting approval.');
  }
  return user;
}

const approveUser = asyncHandler(async (req, res) => {
  const { role } = req.body;
  if (!ALL_ROLES.includes(role)) throw ApiError.badRequest('Choose a valid role for this account.');
  // Bug fix: createUser/updateUser both explicitly reject role
  // 'Sales Agent' (it must only ever be created via POST /sales-agents,
  // which also creates its own SalesAgent document) - this check was
  // missing here, so approving a public signup with role 'Sales Agent'
  // would silently create an ordinary User with that role but no
  // corresponding SalesAgent record, breaking the 1:1 link every other
  // path in this codebase enforces.
  if (role === ROLES.SALES_AGENT) throw ApiError.badRequest(SALES_AGENT_MANAGED_ELSEWHERE);
  const user = await findPublicSignup(req.params.id);
  if (user.emailVerified === false) throw ApiError.badRequest('This account has not verified its email address yet.');
  const before = { role: user.role, approvalStatus: user.approvalStatus };
  user.role = role;
  user.approvalStatus = 'approved';
  user.isActive = true;
  await user.save();
  await recordAudit({ entityType: 'User', entityId: user._id, action: 'APPROVE_SIGNUP', user: req.user, fromValue: before, toValue: { role, approvalStatus: 'approved' } });
  res.json({ success: true, data: user.toSafeJSON() });
});

const rejectUser = asyncHandler(async (req, res) => {
  const user = await findPublicSignup(req.params.id);
  user.approvalStatus = 'rejected';
  await user.save();
  await recordAudit({ entityType: 'User', entityId: user._id, action: 'REJECT_SIGNUP', user: req.user });
  res.json({ success: true, data: user.toSafeJSON() });
});

module.exports = { listUsers, createUser, getUser, updateUser, resetUserPassword, deactivateUser, approveUser, rejectUser };
