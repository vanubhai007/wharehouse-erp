const RolePermission = require('../models/RolePermission');
const ApiError = require('../utils/ApiError');

// Phase D-2: in-memory cache of every role's permission matrix, so a
// protected request never costs a DB round-trip. Invalidated explicitly
// (not on a timer) by permissionController whenever a role's permissions
// are actually written - see invalidateCache below.
let cache = null; // Map<role, Map<moduleName, {view,create,edit,singleDelete,bulkDelete,restore}>>

async function loadCache() {
  const docs = await RolePermission.find({});
  const next = new Map();
  for (const doc of docs) {
    const moduleMap = new Map();
    for (const m of doc.modules) {
      moduleMap.set(m.module, m);
    }
    next.set(doc.role, moduleMap);
  }
  cache = next;
  return cache;
}

async function getCache() {
  if (!cache) await loadCache();
  return cache;
}

function invalidateCache() {
  cache = null;
}

// Usage: router.post('/', authorizeModule('customers', 'create'), ...).
// Sales Agent never reaches here for any migrated module (none of their
// allowed base paths are among the 11 migrated modules' routes - see
// SALES_AGENT_ALLOWED_BASE_PATHS in middleware/auth.js, untouched by D-2),
// but if a role has no RolePermission document at all (e.g. before the
// seed script has run), the lookup below finds nothing and denies by
// default - never an open-by-default failure mode.
function authorizeModule(moduleName, action) {
  return async function (req, res, next) {
    try {
      if (!req.user) throw ApiError.unauthorized();
      const roleMap = (await getCache()).get(req.user.role);
      const modulePermission = roleMap && roleMap.get(moduleName);
      if (!modulePermission || !modulePermission[action]) {
        throw ApiError.forbidden(`Role '${req.user.role}' is not permitted to perform this action`);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { authorizeModule, invalidateCache };
