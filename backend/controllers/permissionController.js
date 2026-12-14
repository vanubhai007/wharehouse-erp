const RolePermission = require('../models/RolePermission');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { PERMISSION_ROLES, PERMISSION_MODULES, PERMISSION_ACTIONS } = require('../config/constants');
const { invalidateCache } = require('../middleware/authorizeModule');
const { buildModulesForRole } = require('../scripts/seedRolePermissions');

// A module added to PERMISSION_MODULES after a role's document was already
// seeded (e.g. 'invoices', added for Permanent Invoice Delete) has no entry
// at all in that stored document - seedRolePermissions.js's own upsert
// deliberately never touches a role that already exists (see its own
// comment), so nothing backfills it automatically. Fills in exactly the
// missing module names, with every one of their actions defaulted to
// false (never a persisted write - purely shapes this response) so a
// missing entry never silently grants anything it wouldn't otherwise.
function withAllModulesFalse(modules) {
  return PERMISSION_MODULES.map((moduleName) => {
    const existing = modules.find((m) => m.module === moduleName);
    if (existing) return existing;
    const entry = { module: moduleName };
    for (const action of PERMISSION_ACTIONS) entry[action] = false;
    return entry;
  });
}

// Same gap as withAllModulesFalse above, but for the Manage Permissions
// table specifically: a missing module is pre-filled with the exact
// values a fresh seed would have given this role (buildModulesForRole -
// the same function scripts/seedRolePermissions.js itself uses), not a
// blind false, so Admin sees 'invoices'.singleDelete already checked on
// load, matching "Admin receives it by default" - exactly as it already
// would be after one Save. Nothing is written until an actual Save; the
// self-service endpoint below (which drives the Delete button itself)
// deliberately does NOT use this - it must only ever reflect what
// authorizeModule's own cache, sourced from the real stored document,
// will actually enforce, never a display-only default.
function withAllModulesDefaulted(role, modules) {
  const defaults = buildModulesForRole(role);
  return PERMISSION_MODULES.map((moduleName) => modules.find((m) => m.module === moduleName) || defaults.find((m) => m.module === moduleName));
}

// Phase D-2. These two routes stay hardcoded Admin-only (see
// permissionRoutes.js) - never governed by the matrix they themselves
// manage, which is the actual defense against an Admin locking every
// Admin out. PERMISSION_MODULES never includes 'users' or 'permissions',
// so there is no module name updatePermissions below could even be asked
// to write that would touch either route's own authorization.
// Self-service: any authenticated role (other than Sales Agent, which is
// already blocked from this entire base path by the existing allowlist)
// can read their OWN role's module grid, to drive frontend nav/button
// visibility - never anyone else's. Frontend hiding is still only a UX
// convenience; the real enforcement is authorizeModule on each route.
const listMyPermissions = asyncHandler(async (req, res) => {
  const doc = await RolePermission.findOne({ role: req.user.role });
  res.json({ success: true, data: doc ? withAllModulesFalse(doc.modules) : [] });
});

const listPermissions = asyncHandler(async (req, res) => {
  const docs = await RolePermission.find({}).sort({ role: 1 });
  res.json({
    success: true,
    data: docs.map((doc) => ({ ...doc.toObject(), modules: withAllModulesDefaulted(doc.role, doc.modules) })),
  });
});

// role is read from the body (never the URL path) - see permissionRoutes.js
// for why: two of the six roles contain a literal '/', which a path
// segment cannot represent.
const updatePermissions = asyncHandler(async (req, res) => {
  const { role, modules } = req.body;
  if (!PERMISSION_ROLES.includes(role)) throw ApiError.badRequest('Invalid role.');
  if (!Array.isArray(modules)) throw ApiError.badRequest('modules must be an array.');
  for (const m of modules) {
    if (!m || !PERMISSION_MODULES.includes(m.module)) throw ApiError.badRequest(`Invalid module: ${m && m.module}`);
    for (const action of PERMISSION_ACTIONS) {
      if (m[action] !== undefined && typeof m[action] !== 'boolean') {
        throw ApiError.badRequest(`'${action}' must be a boolean for module '${m.module}'.`);
      }
    }
  }

  const existing = await RolePermission.findOne({ role });
  if (!existing) throw ApiError.notFound(`No permission record exists for role '${role}' - has the seed script been run?`);
  const before = existing.toObject().modules;

  // Every one of the 11 modules is always present in the saved document,
  // in a fixed order - a module omitted from the request body keeps its
  // current values rather than being dropped or reset to false.
  existing.modules = PERMISSION_MODULES.map((moduleName) => {
    const incoming = modules.find((m) => m.module === moduleName);
    const current = existing.modules.find((m) => m.module === moduleName) || {};
    const entry = { module: moduleName };
    for (const action of PERMISSION_ACTIONS) {
      entry[action] = incoming && incoming[action] !== undefined ? incoming[action] : current[action] || false;
    }
    return entry;
  });
  existing.updatedBy = req.user._id;
  await existing.save();

  // Invalidated only after the write actually commits, so a concurrent
  // request can never read a half-applied cache state.
  invalidateCache();

  await recordAudit({
    entityType: 'RolePermission',
    entityId: existing._id,
    action: 'UPDATE',
    user: req.user,
    fromValue: before,
    toValue: existing.toObject().modules,
    remarks: `Permissions updated for role '${role}'`,
  });

  res.json({ success: true, data: existing });
});

module.exports = { listMyPermissions, listPermissions, updatePermissions };
