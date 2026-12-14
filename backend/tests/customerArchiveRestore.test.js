const request = require('supertest');
const mongoose = require('mongoose');
// Archive/Restore now use a transaction (see customerController.js) - needs
// the replica-set harness, same reason every other transactional controller
// in this codebase already uses it.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let warehouseStaffToken; // unauthorized role for Customer archive/restore
let customerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@customerarchive.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@customerarchive.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  warehouseStaffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@customerarchive.com', password: 'StaffPass123' })).body.data.token;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function createCustomer(name) {
  const res = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name, phone: '9800000001' });
  return res.body.data._id;
}

beforeEach(async () => {
  customerId = await createCustomer(`Archive Test Owner ${Date.now()}-${Math.random()}`);
});

test('archive requires a reason', async () => {
  const res = await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(400);
});

test('archive rejects a whitespace-only reason', async () => {
  const res = await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: '   ' });
  expect(res.status).toBe(400);
});

test('archive succeeds, sets metadata, and never touches isActive', async () => {
  const res = await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Owner closed their account' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(true);
  expect(res.body.data.archiveReason).toBe('Owner closed their account');
  expect(res.body.data.archivedBy).toBeTruthy();
  expect(res.body.data.isActive).toBe(true); // unchanged default, never flipped by archive
});

test('duplicate archive returns 409', async () => {
  await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first archive' });
  const res = await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second attempt' });
  expect(res.status).toBe(409);
});

test('restoring a non-archived record returns 409', async () => {
  const res = await request(app).post(`/api/customers/${customerId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'not archived yet' });
  expect(res.status).toBe(409);
});

test('restore succeeds, clears archive state, requires its own reason, and never touches isActive', async () => {
  await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temporary archive' });

  const missingReason = await request(app).post(`/api/customers/${customerId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(missingReason.status).toBe(400);

  const res = await request(app).post(`/api/customers/${customerId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'owner re-engaged' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(false);
  expect(res.body.data.restoreReason).toBe('owner re-engaged');
  expect(res.body.data.isActive).toBe(true);
});

test('deactivating (isActive=false) is completely independent of archiving', async () => {
  await request(app).post(`/api/customers/${customerId}/active`).set('Authorization', `Bearer ${adminToken}`).send({ isActive: false });
  const afterDeactivate = await request(app).get(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(afterDeactivate.body.data.isActive).toBe(false);
  expect(afterDeactivate.body.data.isArchived).toBe(false);

  await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'archive while inactive' });
  const afterArchive = await request(app).get(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(afterArchive.body.data.isActive).toBe(false); // untouched by archive
  expect(afterArchive.body.data.isArchived).toBe(true);

  await request(app).post(`/api/customers/${customerId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'restore while inactive' });
  const afterRestore = await request(app).get(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(afterRestore.body.data.isActive).toBe(false); // restore never re-activates
  expect(afterRestore.body.data.isArchived).toBe(false);
});

test('an unauthorized role cannot archive or restore', async () => {
  const archive = await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${warehouseStaffToken}`).send({ reason: 'test' });
  expect(archive.status).toBe(403);
  const restore = await request(app).post(`/api/customers/${customerId}/restore`).set('Authorization', `Bearer ${warehouseStaffToken}`).send({ reason: 'test' });
  expect(restore.status).toBe(403);
});

test('invalid and non-existent ids are handled safely, not as a server error', async () => {
  // A malformed ObjectId is a Mongoose CastError, mapped by the existing
  // global errorHandler to 400 (not a leaked 500) - the same pre-existing
  // behavior every other :id route in this codebase already has.
  const malformed = await request(app).post('/api/customers/not-a-valid-id/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(malformed.status).toBe(400);
  const nonExistent = await request(app).post('/api/customers/507f1f77bcf86cd799439011/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(nonExistent.status).toBe(404);
});

test('archiving and restoring record a correctly-shaped, role-snapshotted AuditLog entry', async () => {
  await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });
  const AuditLog = require('../models/AuditLog');
  const archiveLog = await AuditLog.findOne({ entityType: 'Customer', entityId: customerId, action: 'ARCHIVE' });
  expect(archiveLog).toBeTruthy();
  expect(archiveLog.remarks).toBe('audit check');
  expect(archiveLog.performedByRole).toBe('Admin');

  await request(app).post(`/api/customers/${customerId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'restore audit check' });
  const restoreLog = await AuditLog.findOne({ entityType: 'Customer', entityId: customerId, action: 'RESTORE' });
  expect(restoreLog).toBeTruthy();
  expect(restoreLog.performedByRole).toBe('Admin');
});

test('an archived customer is excluded from the default list but included with includeArchived=true', async () => {
  await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'list filter test' });

  const defaultList = await request(app).get('/api/customers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 200 });
  expect(defaultList.body.data.find((c) => c._id === customerId)).toBeUndefined();

  const withArchived = await request(app).get('/api/customers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 200, includeArchived: 'true' });
  expect(withArchived.body.data.find((c) => c._id === customerId)).toBeTruthy();
});

test('an archived Owner does not break a historical Item/Settlement reference - direct findById/populate still resolves it', async () => {
  const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `Archive Ref Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000,
  });
  expect(item.status).toBe(201);
  const Item = require('../models/Item');
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });

  await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'relationship safety test' });

  const itemDetail = await request(app).get(`/api/items/${item.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(itemDetail.status).toBe(200);
  expect(itemDetail.body.data.owner).toBeTruthy();
  expect(itemDetail.body.data.owner._id).toBe(customerId);
});

test('a legacy record with isArchived completely absent (not false) is visible by default, excludable by archiving, and reappears with includeArchived=true', async () => {
  const Customer = require('../models/Customer');
  // Raw driver insert, bypassing Mongoose entirely - no schema default is
  // ever applied, so isArchived is genuinely absent from the stored BSON,
  // not merely `false`. This is the exact scenario the $ne:true fix exists
  // for (a literal `isArchived: false` query filter would NOT have matched
  // this document, since MongoDB's query engine has no knowledge of
  // Mongoose schema defaults).
  const legacyId = new mongoose.Types.ObjectId();
  await Customer.collection.insertOne({
    _id: legacyId, customerId: `CUST-LEGACY-${Date.now()}`, name: 'Legacy Owner', phone: '9800000099',
    isActive: true, createdAt: new Date(), updatedAt: new Date(),
  });

  const defaultList = await request(app).get('/api/customers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
  expect(defaultList.body.data.find((c) => c._id === String(legacyId))).toBeTruthy(); // visible by default

  const archived = await request(app).post(`/api/customers/${legacyId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'archiving a legacy record' });
  expect(archived.status).toBe(200); // the "already archived" conflict check also correctly reads this as not-yet-archived

  const afterArchive = await request(app).get('/api/customers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
  expect(afterArchive.body.data.find((c) => c._id === String(legacyId))).toBeUndefined(); // now excluded

  const withArchived = await request(app).get('/api/customers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500, includeArchived: 'true' });
  expect(withArchived.body.data.find((c) => c._id === String(legacyId))).toBeTruthy(); // visible again when explicitly requested
});

test('audit-write failure rolls back the archive change entirely (atomic transaction proof)', async () => {
  const AuditLog = require('../models/AuditLog');
  const spy = jest.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('simulated audit failure'));

  const res = await request(app).post(`/api/customers/${customerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'should roll back' });
  expect(res.status).toBeGreaterThanOrEqual(500);
  spy.mockRestore();

  const Customer = require('../models/Customer');
  const fresh = await Customer.findById(customerId);
  expect(fresh.isArchived).toBe(false); // entity change rolled back along with the failed audit write
});

// Phase W (T-03 fix): createCustomer no longer spreads req.body directly
// into Customer.create - isActive/isArchived/archivedAt/archivedBy/
// archiveReason/restoredAt/restoredBy/restoreReason must never be settable
// at creation, regardless of what a direct API caller sends. The dedicated
// archive/restore/active endpoints (exercised throughout the rest of this
// file, all still passing unmodified) remain the only way to change them.
describe('Phase W (T-03): customer creation rejects mass-assignment of protected fields', () => {
  test('normal customer creation still works with every legitimate field, and defaults are unchanged', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Mass Assignment Normal Owner',
        businessName: 'Normal Traders',
        customerType: 'Business Owner',
        phone: '9800000099',
        email: 'normal@owner.com',
        address: '1 Main Rd',
        contactPerson: 'Mr Normal',
        gstin: 'GSTNORMAL1',
        billingDetails: 'Net 30',
        agreement: { number: 'AGR-1', ratePerSqFtPerMonth: 12 },
        notes: 'a normal customer',
      });
    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe('Mass Assignment Normal Owner');
    expect(res.body.data.businessName).toBe('Normal Traders');
    expect(res.body.data.customerType).toBe('Business Owner');
    expect(res.body.data.gstin).toBe('GSTNORMAL1');
    expect(res.body.data.agreement.number).toBe('AGR-1');
    expect(res.body.data.isActive).toBe(true); // unchanged schema default
    expect(res.body.data.isArchived).toBe(false); // unchanged schema default
  });

  test('protected fields cannot be injected through the create API', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Mass Assignment Attack Owner',
        phone: '9800000098',
        isActive: false,
        isArchived: true,
        archivedAt: '2020-01-01T00:00:00.000Z',
        archivedBy: new mongoose.Types.ObjectId().toString(),
        archiveReason: 'injected reason',
        restoredAt: '2020-01-01T00:00:00.000Z',
        restoredBy: new mongoose.Types.ObjectId().toString(),
        restoreReason: 'injected restore reason',
      });
    expect(res.status).toBe(201);
    expect(res.body.data.isActive).toBe(true);
    expect(res.body.data.isArchived).toBe(false);
    expect(res.body.data.archivedAt).toBeUndefined();
    expect(res.body.data.archivedBy).toBeUndefined();
    expect(res.body.data.archiveReason).toBeUndefined();
    expect(res.body.data.restoredAt).toBeUndefined();
    expect(res.body.data.restoredBy).toBeUndefined();
    expect(res.body.data.restoreReason).toBeUndefined();

    const stored = await mongoose.connection.collection('customers').findOne({ _id: new mongoose.Types.ObjectId(res.body.data._id) });
    expect(stored.isActive).toBe(true);
    expect(stored.isArchived).toBe(false);
  });

  test('an injected isArchived:true at creation does not hide the record from the default list (it was never actually archived)', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Mass Assignment List Owner', phone: '9800000097', isArchived: true });
    expect(res.status).toBe(201);

    const defaultList = await request(app).get('/api/customers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
    expect(defaultList.body.data.find((c) => c._id === res.body.data._id)).toBeTruthy();
  });

  test('documents and photos remain legitimately settable at creation (unaffected by the fix - see also fileRefs.test.js)', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Mass Assignment Photo Owner', phone: '9800000096', documents: [], photos: [] });
    expect(res.status).toBe(201);
    expect(res.body.data.documents).toEqual([]);
    expect(res.body.data.photos).toEqual([]);
  });
});
