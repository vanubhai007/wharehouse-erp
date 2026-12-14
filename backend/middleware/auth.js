const jwt = require('jsonwebtoken');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const User = require('../models/User');
const { fingerprintMatches } = require('../utils/passwordFingerprint');
const { signInBlock } = require('../utils/accountStatus');
const { ROLES } = require('../config/constants');

// A Sales Agent is a wholly separate portal role, never a general ERP staff
// role - it must never reach any general list/detail endpoint (items,
// customers, buyers, invoices, etc), most of which are intentionally open to
// "any authenticated role" for legitimate staff roles and have no
// per-request role check of their own. Enforced centrally, here, in the one
// place every protected route already passes through - so a future new
// route can never accidentally leave this role unrestricted, rather than
// relying on every route file remembering to exclude it individually.
// '/api/agent-commission-recoveries' added (Phase 12a.2) only for its own
// '/mine' sub-route, which is itself gated authorize(ROLES.SALES_AGENT) and
// scoped server-side to the authenticated agent's own records - every
// other route on that router requires Admin/Accounts or Admin-only, so a
// Sales Agent reaching this base path still cannot touch anything beyond
// '/mine'. Without this entry, the explicitly-required '/mine' endpoint
// would be unreachable by any Sales Agent at all.
const SALES_AGENT_ALLOWED_BASE_PATHS = ['/api/agent-portal', '/api/auth', '/api/agent-commission-recoveries'];

// Verifies the JWT and attaches req.user (without password hash).
const protect = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw ApiError.unauthorized('No authentication token provided');
  }
  const token = header.split(' ')[1];

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    throw ApiError.unauthorized('Invalid or expired token');
  }

  const user = await User.findById(payload.id);
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('User account not found or disabled');
  }
  // Public sign-ups are never issued a token before verification and
  // approval; this also rejects any token for such an account.
  const blocked = signInBlock(user);
  if (blocked) throw new ApiError(403, blocked.message, { code: blocked.code });

  // The token must carry the fingerprint of the user's current password hash,
  // so tokens issued before a password change/reset (or without one) are
  // rejected. The hash is read separately so req.user never holds it.
  const credentials = await User.findById(payload.id).select('password').lean();
  if (!credentials || !fingerprintMatches(payload.pwv, credentials.password, 'access')) {
    throw ApiError.unauthorized('Your session has expired. Please sign in again.');
  }
  // Phase H: while a forced password change is pending, every request is
  // blocked except GET /api/auth/me (so the frontend can detect this state)
  // and POST /api/auth/change-password itself - checked before the Sales
  // Agent path restriction below, so a Sales Agent under a forced change is
  // held to this narrower allowlist, not their usual wider one.
  if (user.mustChangePassword) {
    const allowed = req.baseUrl === '/api/auth' && ((req.method === 'GET' && req.path === '/me') || (req.method === 'POST' && req.path === '/change-password'));
    if (!allowed) {
      throw new ApiError(403, 'You must change your password before continuing.', { code: 'MUST_CHANGE_PASSWORD' });
    }
  }
  if (user.role === ROLES.SALES_AGENT && !SALES_AGENT_ALLOWED_BASE_PATHS.includes(req.baseUrl)) {
    throw ApiError.forbidden('Sales Agent accounts can only use the Agent Portal.');
  }

  req.user = user;
  next();
});

// Restricts a route to the given roles. Usage: authorize('Admin', 'Owner/Approver')
const authorize = (...roles) => (req, res, next) => {
  if (!req.user) throw ApiError.unauthorized();
  if (!roles.includes(req.user.role)) {
    throw ApiError.forbidden(`Role '${req.user.role}' is not permitted to perform this action`);
  }
  next();
};

module.exports = { protect, authorize };
