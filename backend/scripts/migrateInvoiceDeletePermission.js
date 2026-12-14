// Permanent Invoice Delete feature - one-time permission backfill.
//
// IMPORTANT: this script is created but is NOT run by this implementation
// against any database, development or production. It is meant to be run
// manually, once, by someone with explicit authorization to do so, via:
//   node backend/scripts/migrateInvoiceDeletePermission.js
//
// seedRolePermissions.js only ever INSERTS a brand-new role document
// (upsert with $setOnInsert) - it deliberately never touches a role
// document that already exists, so adding 'invoices' to PERMISSION_MODULES
// and to seedRolePermissions.js's own MODULE_DEFINITIONS does nothing by
// itself for a database that was already seeded before this feature
// existed. This script additively backfills exactly one thing into any
// such pre-existing role document: the missing 'invoices' module entry,
// granting singleDelete (and the matching Manage Permissions toggles) to
// Admin only, matching "Initially only Admin can delete invoices" - every
// other role gets the module with everything false, exactly as a fresh
// seed would. It never touches a role document that already has an
// 'invoices' entry (idempotent - safe to run more than once), and never
// touches any other module's existing settings on any role.
//
// RESTART REQUIRED AFTER RUNNING THIS: this script talks to MongoDB
// directly from its own, separate Node process. middleware/
// authorizeModule.js caches every role's permission matrix in the API
// server's memory and only reloads it when invalidateCache() runs INSIDE
// that same running process - which only happens when a change is saved
// through POST/PUT /api/permissions (permissionController.updatePermissions).
// A separate script process has no way to reach into the already-running
// API server's memory, so if that server was already running when this
// script ran, it keeps serving the old (pre-migration) permissions - Admin
// still denied - until the server process itself is restarted. Saving a
// change on the Manage Permissions page never has this problem, because
// it always goes through updatePermissions, which invalidates the cache
// immediately in the same process that serves requests.
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const RolePermission = require('../models/RolePermission');
const { PERMISSION_ROLES } = require('../config/constants');
const { buildModulesForRole } = require('./seedRolePermissions');

async function migrate() {
  await connectDB();
  for (const role of PERMISSION_ROLES) {
    const invoicesEntry = buildModulesForRole(role).find((m) => m.module === 'invoices');
    const res = await RolePermission.updateOne(
      { role, 'modules.module': { $ne: 'invoices' } },
      { $push: { modules: invoicesEntry } }
    );
    console.log(
      res.matchedCount > 0
        ? `Backfilled 'invoices' module for role '${role}' (singleDelete: ${invoicesEntry.singleDelete}).`
        : `Role '${role}' already has an 'invoices' module entry - left untouched.`
    );
  }
  await mongoose.disconnect();
  console.log('Invoice delete permission backfill complete.');
  console.log("IMPORTANT: restart the API server process now if it was already running - see the RESTART REQUIRED note at the top of this file.");
}

if (require.main === module) {
  migrate().catch((err) => {
    console.error('Invoice delete permission backfill failed:', err);
    process.exit(1);
  });
}

module.exports = { migrate };
