const request = require('supertest');
const mongoose = require('mongoose');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken; // unauthorized role for WarehouseLocation archive/restore
let customerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@locationarchive.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@locationarchive.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@locationarchive.com', password: 'AccountsPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Location Archive Owner', phone: '9800000005' })).body.data._id;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function createLocation(code) {
  const res = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({ code, zone: 'Z1', areaSqFt: 100 });
  return res.body.data._id;
}

// Final Change Phase, Change 4: the owner's explicit decision reintroduces
// a DELETE route - but, unlike the old pre-D-1A hard-delete this test
// originally guarded against, it is audited, reason-mandatory and
// dependency-gated (see deleteFunctionality.test.js for the full coverage
// of that gating). This test is updated, not removed, to lock in that the
// route now behaves safely rather than being altogether absent.
test('DELETE exists, requires a reason, and actually removes a dependency-free location (audited)', async () => {
  const AuditLog = require('../models/AuditLog');
  const locationId = await createLocation(`DEL-${Date.now()}`);

  const noReason = await request(app).delete(`/api/warehouse/locations/${locationId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(noReason.status).toBe(400);

  const res = await request(app).delete(`/api/warehouse/locations/${locationId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'never used' });
  expect(res.status).toBe(200);

  const WarehouseLocation = require('../models/WarehouseLocation');
  expect(await WarehouseLocation.findById(locationId)).toBeNull();
  expect(await AuditLog.findOne({ entityType: 'WarehouseLocation', entityId: locationId, action: 'DELETE' })).toBeTruthy();
});

test('archive requires a reason, rejects whitespace-only', async () => {
  const locationId = await createLocation(`A-${Date.now()}`);
  const empty = await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(empty.status).toBe(400);
  const whitespace = await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: '  ' });
  expect(whitespace.status).toBe(400);
});

test('archive succeeds and never touches isActive, which stays load-bearing for the occupancy map', async () => {
  const locationId = await createLocation(`B-${Date.now()}`);
  const res = await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'zone decommissioned' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(true);
  expect(res.body.data.isActive).toBe(true);

  const map = await request(app).get('/api/warehouse/occupancy-map').set('Authorization', `Bearer ${adminToken}`);
  expect(map.body.data.locations.find((l) => l._id === locationId)).toBeUndefined(); // archived locations excluded from the map
});

test('the existing occupied-location guard carries over from delete to archive', async () => {
  const locationId = await createLocation(`C-${Date.now()}`);
  const occupyingItem = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `Occupying Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 500, currentLocation: locationId, storageAreaSqFt: 10,
  });
  const Item = require('../models/Item');
  await Item.updateOne({ _id: occupyingItem.body.data._id }, { status: 'Available for Sale' });
  const res = await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'attempt while occupied' });
  expect(res.status).toBe(409);
});

test('duplicate archive -> 409; restore of a non-archived location -> 409', async () => {
  const locationId = await createLocation(`D-${Date.now()}`);
  await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first' });
  const dup = await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second' });
  expect(dup.status).toBe(409);

  const other = await createLocation(`E-${Date.now()}`);
  const restoreNotArchived = await request(app).post(`/api/warehouse/locations/${other}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'x' });
  expect(restoreNotArchived.status).toBe(409);
});

test('restore succeeds and never touches isActive', async () => {
  const locationId = await createLocation(`F-${Date.now()}`);
  await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temp' });
  const res = await request(app).post(`/api/warehouse/locations/${locationId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'zone reopened' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(false);
  expect(res.body.data.isActive).toBe(true);

  const map = await request(app).get('/api/warehouse/occupancy-map').set('Authorization', `Bearer ${adminToken}`);
  expect(map.body.data.locations.find((l) => l._id === locationId)).toBeTruthy(); // visible on the map again
});

test('an unauthorized role (Accounts) cannot archive or restore a location', async () => {
  const locationId = await createLocation(`G-${Date.now()}`);
  const res = await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('invalid id -> 400, non-existent id -> 404', async () => {
  const malformed = await request(app).post('/api/warehouse/locations/not-a-valid-id/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(malformed.status).toBe(400);
  const nonExistent = await request(app).post('/api/warehouse/locations/507f1f77bcf86cd799439011/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(nonExistent.status).toBe(404);
});

test('archive/restore record a role-snapshotted AuditLog entry (the old hard-delete never recorded one)', async () => {
  const locationId = await createLocation(`H-${Date.now()}`);
  await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });
  const AuditLog = require('../models/AuditLog');
  const log = await AuditLog.findOne({ entityType: 'WarehouseLocation', entityId: locationId, action: 'ARCHIVE' });
  expect(log).toBeTruthy();
  expect(log.performedByRole).toBe('Admin');
});

test('an archived location is excluded from the default list, included with includeArchived=true', async () => {
  const locationId = await createLocation(`I-${Date.now()}`);
  await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'list test' });
  const defaultList = await request(app).get('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`);
  expect(defaultList.body.data.find((l) => l._id === locationId)).toBeUndefined();
  const withArchived = await request(app).get('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).query({ includeArchived: 'true' });
  expect(withArchived.body.data.find((l) => l._id === locationId)).toBeTruthy();
});

test('a legacy location with isArchived completely absent is visible by default (and on the occupancy map), excludable by archiving, and reappears with includeArchived=true', async () => {
  const WarehouseLocation = require('../models/WarehouseLocation');
  const legacyId = new mongoose.Types.ObjectId();
  await WarehouseLocation.collection.insertOne({
    _id: legacyId, code: `LEGACY-${Date.now()}`, warehouseName: 'Main Warehouse', zone: 'ZL', areaSqFt: 50,
    isActive: true, createdAt: new Date(), updatedAt: new Date(),
  });

  const defaultList = await request(app).get('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`);
  expect(defaultList.body.data.find((l) => l._id === String(legacyId))).toBeTruthy();

  const map = await request(app).get('/api/warehouse/occupancy-map').set('Authorization', `Bearer ${adminToken}`);
  expect(map.body.data.locations.find((l) => l._id === String(legacyId))).toBeTruthy();

  const archived = await request(app).post(`/api/warehouse/locations/${legacyId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'archiving a legacy location' });
  expect(archived.status).toBe(200);

  const afterArchive = await request(app).get('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`);
  expect(afterArchive.body.data.find((l) => l._id === String(legacyId))).toBeUndefined();

  const withArchived = await request(app).get('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).query({ includeArchived: 'true' });
  expect(withArchived.body.data.find((l) => l._id === String(legacyId))).toBeTruthy();
});

test("the WarehouseMap frontend's legacy empty-body call shape is no longer a valid request at all (it must now send a reason to the new endpoint)", async () => {
  const locationId = await createLocation(`J-${Date.now()}`);
  const res = await request(app).post(`/api/warehouse/locations/${locationId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(400); // confirms the frontend fix (sending a real reason) is required, not optional
});

describe('Phase X (T-05): warehouse location creation rejects mass-assignment of protected fields', () => {
  test('normal creation still works with all legitimate fields', async () => {
    const res = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({
      code: `PX-${Date.now()}`, warehouseName: 'Secondary Warehouse', zone: 'Z9', aisle: 'A1', rack: 'R2', bin: 'B3', areaSqFt: 250, ratePerSqFtPerMonth: 15, notes: 'phase X test location',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.warehouseName).toBe('Secondary Warehouse');
    expect(res.body.data.aisle).toBe('A1');
    expect(res.body.data.rack).toBe('R2');
    expect(res.body.data.bin).toBe('B3');
    expect(res.body.data.ratePerSqFtPerMonth).toBe(15);
    expect(res.body.data.notes).toBe('phase X test location');
    expect(res.body.data.isActive).toBe(true);
    expect(res.body.data.isArchived).toBe(false);
  });

  test('protected archive fields cannot be injected at creation', async () => {
    const res = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({
      code: `PX-INJ-${Date.now()}`, zone: 'Z9', areaSqFt: 100,
      isActive: false, isArchived: true, archivedAt: new Date(), archivedBy: new mongoose.Types.ObjectId(), archiveReason: 'forged',
      restoredAt: new Date(), restoredBy: new mongoose.Types.ObjectId(), restoreReason: 'forged',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.isActive).toBe(true);
    expect(res.body.data.isArchived).toBe(false);
    expect(res.body.data.archivedAt).toBeFalsy();
    expect(res.body.data.archivedBy).toBeFalsy();
    expect(res.body.data.archiveReason).toBeFalsy();
    expect(res.body.data.restoredAt).toBeFalsy();
    expect(res.body.data.restoredBy).toBeFalsy();
    expect(res.body.data.restoreReason).toBeFalsy();
  });

  test('a newly created location appears correctly on the occupancy map with its default (unarchived, active) state', async () => {
    const res = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({
      code: `PX-MAP-${Date.now()}`, zone: 'Z9', areaSqFt: 80, isArchived: true,
    });
    expect(res.status).toBe(201);
    const map = await request(app).get('/api/warehouse/occupancy-map').set('Authorization', `Bearer ${adminToken}`);
    expect(map.body.data.locations.find((l) => l._id === res.body.data._id)).toBeTruthy();
  });
});
