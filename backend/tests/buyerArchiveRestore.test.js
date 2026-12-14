const request = require('supertest');
const mongoose = require('mongoose');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let warehouseStaffToken;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@buyerarchive.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@buyerarchive.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  warehouseStaffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@buyerarchive.com', password: 'StaffPass123' })).body.data.token;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function createBuyer(name) {
  const res = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name, phone: '9800000002' });
  return res.body.data._id;
}

beforeEach(async () => {
  buyerId = await createBuyer(`Archive Test Buyer ${Date.now()}-${Math.random()}`);
});

test('archive requires a non-whitespace reason', async () => {
  const empty = await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(empty.status).toBe(400);
  const whitespace = await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: '   ' });
  expect(whitespace.status).toBe(400);
});

test('archive succeeds and never touches isActive', async () => {
  const res = await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'duplicate buyer record' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(true);
  expect(res.body.data.isActive).toBe(true);
});

test('duplicate archive is a 409; restoring a non-archived buyer is a 409', async () => {
  await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first' });
  const dup = await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second' });
  expect(dup.status).toBe(409);

  const other = await createBuyer(`Not Archived ${Date.now()}`);
  const restoreNotArchived = await request(app).post(`/api/buyers/${other}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'x' });
  expect(restoreNotArchived.status).toBe(409);
});

test('restore succeeds and never re-activates isActive', async () => {
  await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temp' });
  const res = await request(app).post(`/api/buyers/${buyerId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'buyer returned' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(false);
  expect(res.body.data.isActive).toBe(true);
});

test('an unauthorized role cannot archive or restore', async () => {
  const res = await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${warehouseStaffToken}`).send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('invalid id -> 400, non-existent id -> 404', async () => {
  const malformed = await request(app).post('/api/buyers/not-a-valid-id/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(malformed.status).toBe(400);
  const nonExistent = await request(app).post('/api/buyers/507f1f77bcf86cd799439011/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(nonExistent.status).toBe(404);
});

test('archive/restore record a role-snapshotted AuditLog entry', async () => {
  await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });
  const AuditLog = require('../models/AuditLog');
  const log = await AuditLog.findOne({ entityType: 'Buyer', entityId: buyerId, action: 'ARCHIVE' });
  expect(log.performedByRole).toBe('Admin');
  expect(log.remarks).toBe('audit check');
});

test('an archived buyer is excluded from the default list, included with includeArchived=true', async () => {
  await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'list test' });
  const defaultList = await request(app).get('/api/buyers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 200 });
  expect(defaultList.body.data.find((b) => b._id === buyerId)).toBeUndefined();
  const withArchived = await request(app).get('/api/buyers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 200, includeArchived: 'true' });
  expect(withArchived.body.data.find((b) => b._id === buyerId)).toBeTruthy();
});

test('the new archive fields cannot be set through the generic update endpoint (no bypass)', async () => {
  // buyerValidator requires the normal update fields to be present/valid on
  // every PUT, so a valid name/phone pair is included alongside the
  // attempted bypass fields to reach the controller's own stripping logic.
  const res = await request(app)
    .put(`/api/buyers/${buyerId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Still The Same Buyer', phone: '9800000002', isArchived: true, archiveReason: 'sneaking it in' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(false); // ignored, not applied
});

test('a legacy buyer with isArchived completely absent is visible by default, excludable by archiving, and reappears with includeArchived=true', async () => {
  const Buyer = require('../models/Buyer');
  const legacyId = new mongoose.Types.ObjectId();
  await Buyer.collection.insertOne({
    _id: legacyId, buyerId: `BUY-LEGACY-${Date.now()}`, name: 'Legacy Buyer', phone: '9800000098',
    isActive: true, advanceBalance: 0, createdAt: new Date(), updatedAt: new Date(),
  });

  const defaultList = await request(app).get('/api/buyers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
  expect(defaultList.body.data.find((b) => b._id === String(legacyId))).toBeTruthy();

  const archived = await request(app).post(`/api/buyers/${legacyId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'archiving a legacy buyer' });
  expect(archived.status).toBe(200);

  const afterArchive = await request(app).get('/api/buyers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
  expect(afterArchive.body.data.find((b) => b._id === String(legacyId))).toBeUndefined();

  const withArchived = await request(app).get('/api/buyers').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500, includeArchived: 'true' });
  expect(withArchived.body.data.find((b) => b._id === String(legacyId))).toBeTruthy();
});

test('an archived buyer does not break a historical SaleProposal/Invoice reference', async () => {
  const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Ref Owner', phone: '9800000003' });
  const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `Buyer Ref Item ${Date.now()}`, category: 'Electronics', owner: customer.body.data._id, purchaseCost: 1000,
  });
  const Item = require('../models/Item');
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: 5000 });
  expect(proposal.status).toBe(201);

  await request(app).post(`/api/buyers/${buyerId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'relationship safety test' });

  const detail = await request(app).get(`/api/sale-proposals/${proposal.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(detail.status).toBe(200);
});

describe('Phase X (T-04): buyer creation rejects mass-assignment of protected fields', () => {
  test('normal creation still works with all legitimate fields', async () => {
    const res = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({
      name: 'Phase X Buyer', businessName: 'Phase X Traders', phone: '9800000777', email: 'phasex@buyer.com', address: '12 Market Road', gstin: '22AAAAA0000A1Z5', notes: 'onboarded via phase X test',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.businessName).toBe('Phase X Traders');
    expect(res.body.data.email).toBe('phasex@buyer.com');
    expect(res.body.data.address).toBe('12 Market Road');
    expect(res.body.data.gstin).toBe('22AAAAA0000A1Z5');
    expect(res.body.data.notes).toBe('onboarded via phase X test');
    expect(res.body.data.isActive).toBe(true);
    expect(res.body.data.isArchived).toBe(false);
    expect(res.body.data.advanceBalance).toBe(0);
  });

  test('protected archive/audit fields cannot be injected at creation', async () => {
    const res = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({
      name: 'Injected Buyer', phone: '9800000778',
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

  test('advanceBalance cannot be injected at creation and always starts at the model default', async () => {
    const res = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({
      name: 'Advance Injection Buyer', phone: '9800000779', advanceBalance: 500000,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.advanceBalance).toBe(0);
  });

  test('createdBy cannot be spoofed to another user at creation', async () => {
    const spoofedId = new mongoose.Types.ObjectId();
    const res = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({
      name: 'CreatedBy Spoof Buyer', phone: '9800000780', createdBy: spoofedId,
    });
    expect(res.status).toBe(201);
    const Buyer = require('../models/Buyer');
    const stored = await Buyer.findById(res.body.data._id);
    expect(String(stored.createdBy)).not.toBe(String(spoofedId));
  });
});
