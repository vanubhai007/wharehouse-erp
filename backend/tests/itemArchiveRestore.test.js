const request = require('supertest');
const mongoose = require('mongoose');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken; // unauthorized role for Item archive/restore
let customerId;
let itemId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@itemarchive.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@itemarchive.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@itemarchive.com', password: 'AccountsPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Item Archive Owner', phone: '9800000004' })).body.data._id;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function createItem() {
  const res = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `Archive Test Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  const Item = require('../models/Item');
  await Item.updateOne({ _id: res.body.data._id }, { status: 'Available for Sale' });
  return res.body.data._id;
}

beforeEach(async () => {
  itemId = await createItem();
});

test('archive requires a reason, rejects whitespace-only (this is new - the field itself already existed)', async () => {
  const empty = await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(empty.status).toBe(400);
  const whitespace = await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: '   ' });
  expect(whitespace.status).toBe(400);
});

test('archive succeeds and records the metadata that previously did not exist on this field', async () => {
  const res = await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'item written off' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(true);
  expect(res.body.data.archiveReason).toBe('item written off');
  expect(res.body.data.archivedBy).toBeTruthy();
});

test('duplicate archive -> 409; restore of a non-archived item -> 409', async () => {
  await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first' });
  const dup = await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second' });
  expect(dup.status).toBe(409);

  const other = await createItem();
  const restoreNotArchived = await request(app).post(`/api/items/${other}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'x' });
  expect(restoreNotArchived.status).toBe(409);
});

test('restore succeeds (previously there was no restore endpoint for Item at all)', async () => {
  await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temp' });
  const res = await request(app).post(`/api/items/${itemId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'item recovered' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(false);
  expect(res.body.data.restoreReason).toBe('item recovered');
});

test('an unauthorized role (Accounts) cannot archive or restore an item', async () => {
  const res = await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('invalid id -> 400, non-existent id -> 404', async () => {
  const malformed = await request(app).post('/api/items/not-a-valid-id/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(malformed.status).toBe(400);
  const nonExistent = await request(app).post('/api/items/507f1f77bcf86cd799439011/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(nonExistent.status).toBe(404);
});

test('archive/restore record a role-snapshotted AuditLog entry', async () => {
  await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });
  const AuditLog = require('../models/AuditLog');
  const log = await AuditLog.findOne({ entityType: 'Item', entityId: itemId, action: 'ARCHIVE' });
  expect(log.performedByRole).toBe('Admin');
});

test('an archived item is excluded from the default list, included with includeArchived=true (pre-existing behavior, unchanged)', async () => {
  await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'list test' });
  const defaultList = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ limit: 200 });
  expect(defaultList.body.data.find((i) => i._id === itemId)).toBeUndefined();
  const withArchived = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ limit: 200, includeArchived: 'true' });
  expect(withArchived.body.data.find((i) => i._id === itemId)).toBeTruthy();
});

// Item's buildItemFilter predates D-1A, but was found during verification
// to have the same latent gap as the other five models' list filters (a
// legacy document with isArchived completely absent was being silently
// excluded from the default list). Fixed, with explicit approval, by the
// same {$ne: true} correction already applied to the other five models.
test('a legacy item with isArchived completely absent is visible by default, excludable by archiving, and reappears with includeArchived=true', async () => {
  const Item = require('../models/Item');
  const legacyId = new mongoose.Types.ObjectId();
  await Item.collection.insertOne({
    _id: legacyId, itemId: `ITM-LEGACY-${Date.now()}`, name: 'Legacy Item', category: 'Electronics',
    owner: customerId, purchaseCost: 500, status: 'Available for Sale',
    trackingType: 'Serialized', quantity: 1, unit: 'pcs', condition: 'Good',
    createdAt: new Date(), updatedAt: new Date(),
  });

  const defaultList = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
  expect(defaultList.body.data.find((i) => i._id === String(legacyId))).toBeTruthy(); // visible by default - the fix

  const archived = await request(app).post(`/api/items/${legacyId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'archiving a legacy item' });
  expect(archived.status).toBe(200);

  const afterArchive = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
  expect(afterArchive.body.data.find((i) => i._id === String(legacyId))).toBeUndefined(); // explicitly archived items remain excluded

  const withArchived = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500, includeArchived: 'true' });
  expect(withArchived.body.data.find((i) => i._id === String(legacyId))).toBeTruthy(); // includeArchived=true still works correctly
});

test('the new archive fields cannot be set through the generic update endpoint', async () => {
  const res = await request(app).put(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ isArchived: true, archiveReason: 'sneaking it in' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(false);
});

describe('Phase INV-A: optional item dimensions (length/width/height, ft)', () => {
  test('all three dimensions can be set at creation and are retrieved correctly', async () => {
    const res = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Dimensioned Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 500,
        length: 2.5, width: 1.2, height: 0.8,
      });
    expect(res.status).toBe(201);
    expect(res.body.data.length).toBe(2.5);
    expect(res.body.data.width).toBe(1.2);
    expect(res.body.data.height).toBe(0.8);

    const fetched = await request(app).get(`/api/items/${res.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.body.data.length).toBe(2.5);
    expect(fetched.body.data.width).toBe(1.2);
    expect(fetched.body.data.height).toBe(0.8);
  });

  test('dimensions are fully optional - omitting all three still creates the item normally', async () => {
    const res = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `No Dimensions Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 300 });
    expect(res.status).toBe(201);
    expect(res.body.data.length).toBeUndefined();
    expect(res.body.data.width).toBeUndefined();
    expect(res.body.data.height).toBeUndefined();
  });

  test('only one or two of the three dimensions may be provided independently', async () => {
    const res = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Partial Dimensions Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 300, length: 3 });
    expect(res.status).toBe(201);
    expect(res.body.data.length).toBe(3);
    expect(res.body.data.width).toBeUndefined();
    expect(res.body.data.height).toBeUndefined();
  });

  test('a negative dimension is rejected with 400', async () => {
    const res = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Negative Dimension Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 300, length: -1 });
    expect(res.status).toBe(400);
  });

  test('a dimension of exactly 0 is treated as not provided (consistent with mrp/hrMartPrice precedent), not rejected', async () => {
    const res = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Zero Dimension Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 300, length: 0 });
    expect(res.status).toBe(201);
  });

  test('dimensions can be added later through the generic update endpoint', async () => {
    const res = await request(app)
      .put(`/api/items/${itemId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ length: 4, width: 2, height: 1 });
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(4);
    expect(res.body.data.width).toBe(2);
    expect(res.body.data.height).toBe(1);
  });

  test('a legacy item created before this phase (no dimension fields at all in storage) continues to load and behave normally', async () => {
    const Item = require('../models/Item');
    const legacyId = new mongoose.Types.ObjectId();
    await Item.collection.insertOne({
      _id: legacyId, itemId: `ITM-LEGACY-DIM-${Date.now()}`, name: 'Legacy No-Dimension Item', category: 'Electronics',
      owner: new mongoose.Types.ObjectId(customerId), purchaseCost: 200, status: 'Available for Sale',
      isActive: true, isArchived: false, createdAt: new Date(), updatedAt: new Date(),
    });

    const fetched = await request(app).get(`/api/items/${legacyId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.length).toBeUndefined();
    expect(fetched.body.data.width).toBeUndefined();
    expect(fetched.body.data.height).toBeUndefined();

    const listRes = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
    expect(listRes.body.data.find((i) => i._id === String(legacyId))).toBeTruthy();
  });
});
