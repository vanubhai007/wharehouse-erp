const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || 'test-reset-secret';
process.env.JWT_EXPIRES_IN = '1h';

let replset;

// Phase D-2: see testUtils.js's own copy of this function for why it
// exists - kept duplicated (not imported from there) so this file has no
// dependency on testUtils.js, matching its existing "no dependency between
// the two harnesses" design.
async function seedRolePermissionsForTests() {
  const RolePermission = require('../models/RolePermission');
  const { PERMISSION_ROLES } = require('../config/constants');
  const { buildModulesForRole } = require('../scripts/seedRolePermissions');
  await RolePermission.insertMany(
    PERMISSION_ROLES.map((role) => ({ role, modules: buildModulesForRole(role) }))
  );
}

// Same shape as testUtils.js's startTestDb/stopTestDb, but backed by a
// single-node replica set instead of a standalone mongod. This is only for
// test files that exercise a code path using real MongoDB transactions
// (mongoose.startSession()/withTransaction(), e.g. paymentController's
// createPayment) - a standalone server cannot run transactions at all
// ("Transaction numbers are only allowed on a replica set member or
// mongos"). Every other test file keeps using the plain testUtils.js.
async function startTestDb() {
  try {
    replset = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  } catch (err) {
    throw new Error(
      `Could not start the in-memory MongoDB replica-set test server (first run downloads a mongod binary from fastdl.mongodb.org). ` +
        `If this environment blocks outbound access to that host, either allow it once (the binary is then cached), ` +
        `or run these integration tests in an environment with a real replica-set MongoDB reachable via MONGO_URI. Original error: ${err.message}`
    );
  }
  const uri = replset.getUri();
  await mongoose.connect(uri, { dbName: 'hrwarehouse_test_txn' });
  await seedRolePermissionsForTests();
}

async function stopTestDb() {
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
  }
  if (replset) await replset.stop();
}

module.exports = { startTestDb, stopTestDb };
