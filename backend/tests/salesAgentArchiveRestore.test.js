const request = require('supertest');
const mongoose = require('mongoose');
// SalesAgent creation itself already uses a transaction (createAgent), and
// archive/restore now do too - needs the replica-set harness.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken; // unauthorized role for SalesAgent archive/restore (Admin-only)
let agentRecordId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@agentarchive.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@agentarchive.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@agentarchive.com', password: 'AccountsPass123' })).body.data.token;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function createAgent() {
  const res = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `Archive Test Agent ${Date.now()}-${Math.random()}`, email: `agent${Date.now()}${Math.random()}@agentarchive.com`, password: 'AgentPass123', commissionPercent: 10 });
  return res.body.data._id;
}

beforeEach(async () => {
  agentRecordId = await createAgent();
});

test('archive requires a reason, rejects whitespace-only', async () => {
  const empty = await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(empty.status).toBe(400);
  const whitespace = await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: '  ' });
  expect(whitespace.status).toBe(400);
});

test('archive succeeds and never touches isActive', async () => {
  const res = await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'agent left the company' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(true);
  expect(res.body.data.isActive).toBe(true);
});

test('duplicate archive -> 409; restore of a non-archived agent -> 409', async () => {
  await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first' });
  const dup = await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second' });
  expect(dup.status).toBe(409);

  const other = await createAgent();
  const restoreNotArchived = await request(app).post(`/api/sales-agents/${other}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'x' });
  expect(restoreNotArchived.status).toBe(409);
});

test('restore succeeds and never re-activates isActive', async () => {
  await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temp' });
  const res = await request(app).post(`/api/sales-agents/${agentRecordId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'agent rehired' });
  expect(res.status).toBe(200);
  expect(res.body.data.isArchived).toBe(false);
  expect(res.body.data.isActive).toBe(true);
});

test('only Admin may archive/restore a Sales Agent - Accounts is rejected', async () => {
  const res = await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('invalid id -> 400, non-existent id -> 404', async () => {
  const malformed = await request(app).post('/api/sales-agents/not-a-valid-id/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(malformed.status).toBe(400);
  const nonExistent = await request(app).post('/api/sales-agents/507f1f77bcf86cd799439011/archive').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(nonExistent.status).toBe(404);
});

test('archive/restore record a role-snapshotted AuditLog entry', async () => {
  await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });
  const AuditLog = require('../models/AuditLog');
  const log = await AuditLog.findOne({ entityType: 'SalesAgent', entityId: agentRecordId, action: 'ARCHIVE' });
  expect(log.performedByRole).toBe('Admin');
});

test('a legacy agent with isArchived completely absent is visible by default, excludable by archiving, and reappears with includeArchived=true', async () => {
  const SalesAgent = require('../models/SalesAgent');
  const legacyId = new mongoose.Types.ObjectId();
  await SalesAgent.collection.insertOne({
    _id: legacyId, agentId: `AGT-LEGACY-${Date.now()}`, name: 'Legacy Agent', commissionPercent: 10,
    isActive: true, user: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(),
  });

  const defaultList = await request(app).get('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
  expect(defaultList.body.data.find((a) => a._id === String(legacyId))).toBeTruthy();

  const archived = await request(app).post(`/api/sales-agents/${legacyId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'archiving a legacy agent' });
  expect(archived.status).toBe(200);

  const afterArchive = await request(app).get('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500 });
  expect(afterArchive.body.data.find((a) => a._id === String(legacyId))).toBeUndefined();

  const withArchived = await request(app).get('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).query({ limit: 500, includeArchived: 'true' });
  expect(withArchived.body.data.find((a) => a._id === String(legacyId))).toBeTruthy();
});

test('an archived agent is excluded from the default list, included with includeArchived=true', async () => {
  await request(app).post(`/api/sales-agents/${agentRecordId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'list test' });
  const defaultList = await request(app).get('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).query({ limit: 200 });
  expect(defaultList.body.data.find((a) => a._id === agentRecordId)).toBeUndefined();
  const withArchived = await request(app).get('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).query({ limit: 200, includeArchived: 'true' });
  expect(withArchived.body.data.find((a) => a._id === agentRecordId)).toBeTruthy();
});
