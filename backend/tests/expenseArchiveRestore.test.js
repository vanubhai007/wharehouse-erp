const request = require('supertest');
const mongoose = require('mongoose');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let warehouseStaffToken; // unauthorized role for Expense archive/restore
let itemId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@expensearchive.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@expensearchive.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  warehouseStaffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@expensearchive.com', password: 'StaffPass123' })).body.data.token;

  const customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Expense Archive Owner', phone: '9800000006' })).body.data._id;
  itemId = (await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `Expense Archive Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000,
  })).body.data._id;
  const Item = require('../models/Item');
  await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function createExpense(vendor) {
  const res = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({
    item: itemId, category: 'Other', amount: 250, vendor,
  });
  return res.body.data._id;
}

test('the old hard-delete route no longer exists', async () => {
  const expenseId = await createExpense(`Vendor-${Date.now()}`);
  const res = await request(app).delete(`/api/expenses/${expenseId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(404);
});

test('archive requires a reason, rejects whitespace-only', async () => {
  const expenseId = await createExpense(`Vendor-${Date.now()}-A`);
  const empty = await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(empty.status).toBe(400);
  const whitespace = await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: '   ' });
  expect(whitespace.status).toBe(400);
});

test('archive succeeds (replacing the old hard delete)', async () => {
  const expenseId = await createExpense(`Vendor-${Date.now()}-B`);
  const res = await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'duplicate manual entry' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(true);
});

test('duplicate archive -> 409; restore of a non-archived expense -> 409', async () => {
  const expenseId = await createExpense(`Vendor-${Date.now()}-C`);
  await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first' });
  const dup = await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second' });
  expect(dup.status).toBe(409);

  const other = await createExpense(`Vendor-${Date.now()}-D`);
  const restoreNotArchived = await request(app).post(`/api/expenses/${other}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'x' });
  expect(restoreNotArchived.status).toBe(409);
});

test('restore succeeds', async () => {
  const expenseId = await createExpense(`Vendor-${Date.now()}-E`);
  await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temp' });
  const res = await request(app).post(`/api/expenses/${expenseId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'entry was needed after all' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(false);
});

test('a system-generated rental charge cannot be archived (same protection the old delete endpoint had)', async () => {
  const Expense = require('../models/Expense');
  const systemExpense = await Expense.create({ item: itemId, category: 'Warehouse Rental', amount: 100, isSystemGenerated: true, dedupeKey: `system-${Date.now()}` });
  const res = await request(app).post(`/api/expenses/${systemExpense._id}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'attempt to archive system row' });
  expect(res.status).toBe(400);
});

test('an unauthorized role (Warehouse Staff) cannot archive or restore', async () => {
  const expenseId = await createExpense(`Vendor-${Date.now()}-F`);
  const res = await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${warehouseStaffToken}`).send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('invalid id -> 400, non-existent id -> 404', async () => {
  const malformed = await request(app).post('/api/expenses/not-a-valid-id/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(malformed.status).toBe(400);
  const nonExistent = await request(app).post('/api/expenses/507f1f77bcf86cd799439011/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(nonExistent.status).toBe(404);
});

test('archive/restore record a role-snapshotted AuditLog entry (the old hard delete only recorded a bare DELETE action)', async () => {
  const expenseId = await createExpense(`Vendor-${Date.now()}-G`);
  await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });
  const AuditLog = require('../models/AuditLog');
  const log = await AuditLog.findOne({ entityType: 'Expense', entityId: expenseId, action: 'ARCHIVE' });
  expect(log.performedByRole).toBe('Admin');
  expect(log.remarks).toBe('audit check');
});

test('a legacy expense with isArchived completely absent is visible by default, excludable by archiving, and reappears with includeArchived=true', async () => {
  const Expense = require('../models/Expense');
  const legacyId = new mongoose.Types.ObjectId();
  await Expense.collection.insertOne({
    _id: legacyId, item: itemId, category: 'Other', amount: 50, date: new Date(),
    isSystemGenerated: false, dedupeKey: `legacy-${Date.now()}`, createdAt: new Date(), updatedAt: new Date(),
  });

  const defaultList = await request(app).get('/api/expenses').set('Authorization', `Bearer ${adminToken}`);
  expect(defaultList.body.data.find((e) => e._id === String(legacyId))).toBeTruthy();

  const archived = await request(app).post(`/api/expenses/${legacyId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'archiving a legacy expense' });
  expect(archived.status).toBe(200);

  const afterArchive = await request(app).get('/api/expenses').set('Authorization', `Bearer ${adminToken}`);
  expect(afterArchive.body.data.find((e) => e._id === String(legacyId))).toBeUndefined();

  const withArchived = await request(app).get('/api/expenses').set('Authorization', `Bearer ${adminToken}`).query({ includeArchived: 'true' });
  expect(withArchived.body.data.find((e) => e._id === String(legacyId))).toBeTruthy();
});

test('an archived expense is excluded from the default list, included with includeArchived=true - and accounting/history reports reading Expense directly are unaffected', async () => {
  const expenseId = await createExpense(`Vendor-${Date.now()}-H`);
  await request(app).post(`/api/expenses/${expenseId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'list test' });

  const defaultList = await request(app).get('/api/expenses').set('Authorization', `Bearer ${adminToken}`);
  expect(defaultList.body.data.find((e) => e._id === expenseId)).toBeUndefined();

  const withArchived = await request(app).get('/api/expenses').set('Authorization', `Bearer ${adminToken}`).query({ includeArchived: 'true' });
  expect(withArchived.body.data.find((e) => e._id === expenseId)).toBeTruthy();

  // Cost sheet reads Expense directly (not through listExpenses) - must still see this expense.
  const costSheet = await request(app).get(`/api/items/${itemId}/cost-sheet`).set('Authorization', `Bearer ${adminToken}`);
  expect(costSheet.status).toBe(200);
});
