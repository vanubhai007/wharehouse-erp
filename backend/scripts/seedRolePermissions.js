// Phase D-2 role permission seed script.
//
// IMPORTANT: this script is created but is NOT run by this implementation
// against any database, development or production. It is meant to be run
// manually, once, by someone with explicit authorization to do so, via:
//   node backend/scripts/seedRolePermissions.js
//
// It populates backend/models/RolePermission.js with exactly the role sets
// every migrated route already used before D-2 (re-derived directly from
// each route file's source, not assumed) - see the D-2 blueprint's module
// table. Running it is idempotent: an existing role document's `modules`
// array is left untouched (upsert with $setOnInsert), so re-running this
// script after an Admin has already customized permissions through the
// Manage Permissions page never overwrites their changes.
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const RolePermission = require('../models/RolePermission');
const { ROLES, PERMISSION_ROLES, PERMISSION_MODULES } = require('../config/constants');

// "open" modules are those with no authorize() at all on their GET routes
// today - every non-Sales-Agent role can view them, so every one of the 6
// PERMISSION_ROLES gets view:true.
const OPEN_VIEW = Object.fromEntries(PERMISSION_ROLES.map((r) => [r, true]));

// manageRoles = the exact hardcoded role set each module's create/edit
// (and, for the six D-1A models, singleDelete/restore too) already used.
// bulkDelete is false for every role on every module - no bulk-action UI
// exists anywhere in this app yet; an Admin must explicitly opt a role in
// through the new Manage Permissions page.
const MODULE_DEFINITIONS = [
  { module: 'customers', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.ACCOUNTS], hasArchiveRestore: true },
  { module: 'buyers', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.SALES_MANAGER], hasArchiveRestore: true },
  // Global Delete Management System, Phase 1: Buyer Inquiries gets
  // singleDelete/restore too now, but - unlike create/edit, which keep
  // their existing Sales/Buyer Manager grant unchanged - delete is
  // Admin-only by default (deleteRoles narrows just the delete/restore
  // actions; every other module below has no deleteRoles, so it keeps
  // exactly its old behavior of delete following the same roles as
  // create/edit).
  { module: 'buyerEnquiries', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.SALES_MANAGER], hasArchiveRestore: true, deleteRoles: [ROLES.ADMIN] },
  { module: 'salesAgents', view: { [ROLES.ADMIN]: true }, manageRoles: [ROLES.ADMIN], hasArchiveRestore: true },
  { module: 'items', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.WAREHOUSE_STAFF], hasArchiveRestore: true },
  { module: 'warehouseLocations', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER], hasArchiveRestore: true },
  { module: 'expenses', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.ACCOUNTS], hasArchiveRestore: true },
  { module: 'refurbishment', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.WAREHOUSE_STAFF], hasArchiveRestore: false },
  // Global Delete Management System: same deleteRoles narrowing as
  // buyerEnquiries/salesInquiries above - delete is Admin-only by
  // default, while create/edit keep their existing Sales Manager grant.
  { module: 'saleProposals', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.SALES_MANAGER], hasArchiveRestore: true, deleteRoles: [ROLES.ADMIN] },
  // Global Delete Management System, Phase 1: same deleteRoles narrowing as
  // buyerEnquiries above, same reasoning.
  { module: 'salesInquiries', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.SALES_MANAGER], hasArchiveRestore: true, deleteRoles: [ROLES.ADMIN] },
  { module: 'dispatch', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.SALES_MANAGER], hasArchiveRestore: false },
  // Permanent Invoice Delete: Admin-only by default - singleDelete is the
  // only action this module actually governs (invoiceRoutes.js); an Admin
  // can grant it to any other role from Manage Permissions.
  { module: 'invoices', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN], hasArchiveRestore: true },
  // Owner Space Rent Management, Phase 1a: same manageRoles as 'expenses'
  // (financial, not warehouse-operational-only). singleDelete is the only
  // action this module actually governs today (voiding an Owner Rent
  // Payment) - restore is seeded anyway for Manage Permissions UI
  // completeness, same precedent as 'invoices' above.
  { module: 'ownerRent', view: OPEN_VIEW, manageRoles: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.ACCOUNTS], hasArchiveRestore: true },
];

// Sanity check against PERMISSION_MODULES, so this script and the shared
// constant can never silently drift apart.
const definedModules = MODULE_DEFINITIONS.map((d) => d.module).sort();
const expectedModules = [...PERMISSION_MODULES].sort();
if (JSON.stringify(definedModules) !== JSON.stringify(expectedModules)) {
  throw new Error('seedRolePermissions.js module list does not match PERMISSION_MODULES - fix before running.');
}

function buildModulesForRole(role) {
  return MODULE_DEFINITIONS.map(({ module, view, manageRoles, hasArchiveRestore, deleteRoles }) => {
    const manage = manageRoles.includes(role);
    // deleteRoles, where given, narrows ONLY singleDelete/restore to a
    // smaller role set than create/edit - every module without it keeps
    // its original behavior exactly (delete following the same roles as
    // create/edit).
    const canDelete = (deleteRoles || manageRoles).includes(role);
    return {
      module,
      view: view[role] === true,
      create: manage,
      edit: manage,
      singleDelete: hasArchiveRestore && canDelete,
      bulkDelete: false,
      restore: hasArchiveRestore && canDelete,
    };
  });
}

async function seed() {
  await connectDB();
  for (const role of PERMISSION_ROLES) {
    const modules = buildModulesForRole(role);
    await RolePermission.updateOne(
      { role },
      { $setOnInsert: { role, modules } },
      { upsert: true }
    );
    console.log(`Seeded (or already present, left untouched): ${role}`);
  }
  await mongoose.disconnect();
  console.log('Role permission seeding complete.');
}

if (require.main === module) {
  seed().catch((err) => {
    console.error('Role permission seeding failed:', err);
    process.exit(1);
  });
}

module.exports = { buildModulesForRole, MODULE_DEFINITIONS };
