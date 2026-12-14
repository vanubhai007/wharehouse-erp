const request = require('supertest');
const Item = require('../models/Item');
// reverseSettlement's Settled path now uses a Mongo transaction (Phase
// 12a.2, Day 2), which a standalone mongod cannot run - needs the
// replica-set harness, same as settlementReversalWorkflow's sibling files.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesToken;
let approverToken;
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@settlerev.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@settlerev.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@settlerev.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@settlerev.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@settlerev.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@settlerev.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@settlerev.com', password: 'ApproverPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'SettleRev Owner', phone: '9444400001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'SettleRev Buyer', phone: '9444400002' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function runChainToConverted(price) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `SettleRev Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  return proposal.body.data._id;
}

// Phase 12a.5: the new settlement must carry the sentinel field, and
// reversing it (Pending path) must unset it, so a corrected replacement
// for the same proposal is never blocked by the real database index.
test('a new settlement has activeForDuplicateCheck true, and reversing it (Pending path) unsets that field', async () => {
  const proposalId = await runChainToConverted(5100);
  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(created.body.data.activeForDuplicateCheck).toBe(true);

  const res = await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'wrong commission rate used' });
  expect(res.status).toBe(200);
  expect(res.body.data.activeForDuplicateCheck).toBeUndefined();
});

test('a Pending settlement can be reversed with a reason, by Admin/Accounts', async () => {
  const proposalId = await runChainToConverted(5000);
  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(created.body.data.status).toBe('Pending');

  const res = await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'wrong commission rate used' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Reversed');
  expect(res.body.data.reversalReason).toBe('wrong commission rate used');
});

test('reversal without a reason is rejected (400)', async () => {
  const proposalId = await runChainToConverted(4500);
  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  const res = await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(400);
});

test('reversing the same settlement twice is rejected (409)', async () => {
  const proposalId = await runChainToConverted(4200);
  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  const first = await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dup test' });
  expect(first.status).toBe(200);
  const second = await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dup test 2' });
  expect(second.status).toBe(409);
});

// Phase 12a.2 Day 2 superseded the original Phase 12a behavior here
// (reversing a Settled settlement was unconditionally rejected because no
// recovery ledger existed). An OwnerSettlementRecovery ledger now exists
// (see ownerSettlementRecoveryWorkflow.test.js for its full coverage), so
// a Settled settlement CAN now be reversed - but only together with an
// explicit recoveryAmountDue. Omitting it is correctly rejected as a
// missing required field (400), not as a blanket "Settled reversal
// unsupported" (409).
test('reversing an already-Settled settlement without recoveryAmountDue is rejected as a missing field, not a blanket block', async () => {
  const proposalId = await runChainToConverted(3800);
  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  const settled = await request(app).post(`/api/settlements/${created.body.data._id}/settle`).set('Authorization', `Bearer ${adminToken}`).send({ paymentReference: 'TXN-1' });
  expect(settled.body.data.status).toBe('Settled');

  const withoutRecoveryAmount = await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'attempt after settle' });
  expect(withoutRecoveryAmount.status).toBe(400);

  const withRecoveryAmount = await request(app)
    .post(`/api/settlements/${created.body.data._id}/reverse`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ reason: 'attempt after settle, now with recovery', recoveryAmountDue: settled.body.data.ownerPayable });
  expect(withRecoveryAmount.status).toBe(200);
  expect(withRecoveryAmount.body.data.status).toBe('Reversed');
  expect(withRecoveryAmount.body.recovery).toBeTruthy();
  // Phase 12a.5: the Settled-path reversal (inside the transaction) must
  // also unset the sentinel field, not just flip status.
  expect(withRecoveryAmount.body.data.activeForDuplicateCheck).toBeUndefined();
});

test('a corrected settlement can be created for the same proposal after a reversal (partial unique index)', async () => {
  const proposalId = await runChainToConverted(3600);
  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'needs correction' });

  const corrected = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(corrected.status).toBe(201);
  expect(corrected.body.data.status).toBe('Pending');
  expect(corrected.body.data._id).not.toBe(created.body.data._id);
});

test('Warehouse Staff cannot reverse a settlement', async () => {
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@settlerev.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  const staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@settlerev.com', password: 'StaffPass123' })).body.data.token;

  const proposalId = await runChainToConverted(3400);
  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  const res = await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${staffToken}`).send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('audit log records the reversal with reason and before/after state', async () => {
  const proposalId = await runChainToConverted(3200);
  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  await request(app).post(`/api/settlements/${created.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });

  const mongoose = require('mongoose');
  const auditEntry = await mongoose.connection.collection('auditlogs').findOne({ entityType: 'Settlement', action: 'REVERSE', entityId: new mongoose.Types.ObjectId(created.body.data._id) });
  expect(auditEntry).toBeTruthy();
  expect(auditEntry.remarks).toBe('audit check');
  expect(auditEntry.fromValue.status).toBe('Pending');
  expect(auditEntry.toValue.status).toBe('Reversed');
});
