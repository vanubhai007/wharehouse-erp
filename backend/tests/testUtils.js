const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || 'test-reset-secret';
process.env.JWT_EXPIRES_IN = '1h';

let mongod;

// Phase D-2: every fresh test database needs the exact same RolePermission
// data the real seed script (scripts/seedRolePermissions.js) would create,
// so every existing test for a now-migrated route keeps seeing byte-
// identical behavior without that test file needing to know this concept
// exists. Reuses the real seed script's own role-building logic rather
// than duplicating the matrix a third time.
async function seedRolePermissionsForTests() {
  const RolePermission = require('../models/RolePermission');
  const { PERMISSION_ROLES } = require('../config/constants');
  const { buildModulesForRole } = require('../scripts/seedRolePermissions');
  await RolePermission.insertMany(
    PERMISSION_ROLES.map((role) => ({ role, modules: buildModulesForRole(role) }))
  );
}

async function startTestDb() {
  try {
    mongod = await MongoMemoryServer.create();
  } catch (err) {
    throw new Error(
      `Could not start the in-memory MongoDB test server (first run downloads a mongod binary from fastdl.mongodb.org). ` +
        `If this environment blocks outbound access to that host, either allow it once (the binary is then cached), ` +
        `or run these integration tests in an environment with a real MongoDB reachable via MONGO_URI. Original error: ${err.message}`
    );
  }
  const uri = mongod.getUri();
  await mongoose.connect(uri, { dbName: 'hrwarehouse_test' });
  await seedRolePermissionsForTests();
}

async function stopTestDb() {
  // readyState 1 = connected. If startTestDb never got that far (e.g. the
  // mongod binary could not be downloaded), there is nothing to clean up.
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
  }
  if (mongod) await mongod.stop();
}

module.exports = { startTestDb, stopTestDb };
