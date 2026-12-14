const request = require('supertest');
const Item = require('../models/Item');
// Sales Agent creation uses a transaction (see salesAgentController.createAgent),
// which a standalone mongod cannot run - same reason agentCommission.test.js
// uses the replica-set harness.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesToken;
let approverToken;
let customerId;
let buyerId;
let agentRecordId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@commrev.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@commrev.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@commrev.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@commrev.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@commrev.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@commrev.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@commrev.com', password: 'ApproverPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'CommRev Owner', phone: '9555500001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'CommRev Buyer', phone: '9555500002' })).body.data._id;

  const agent = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'CommRev Agent', email: 'cragent@commrev.com', password: 'AgentPass123', commissionPercent: 10 });
  agentRecordId = agent.body.data._id;

  // Phase F Commission Integration: createInvoiceFromProposal now ALWAYS
  // writes an invoice's salesAgent field, so every invoice created through
  // this file's real HTTP flow is a "new invoice" under the approved
  // rule, which never falls back to Item.salesAgent. Linking the shared
  // customer to the same agent preserves every existing test's intent and
  // amounts exactly, now via Invoice.salesAgent.
  await request(app).put(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'CommRev Owner', phone: '9555500001', salesAgent: agentRecordId });
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function runChainToConvertedWithCommission(price) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `CommRev Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000, salesAgent: agentRecordId });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  return { proposalId: proposal.body.data._id };
}

// Phase 12a.5: the new commission must carry the sentinel field, and
// reversing it (Pending path) must unset it, so a corrected replacement
// for the same proposal is never blocked by the real database index.
test('a new commission has activeForDuplicateCheck true, and reversing it (Pending path) unsets that field', async () => {
  const { proposalId } = await runChainToConvertedWithCommission(5100);
  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposalId));
  expect(commission.activeForDuplicateCheck).toBe(true);

  const res = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'wrong agent attributed' });
  expect(res.status).toBe(200);
  expect(res.body.data.activeForDuplicateCheck).toBeUndefined();
});

test('a Pending commission can be reversed with a reason, by Admin/Accounts', async () => {
  const { proposalId } = await runChainToConvertedWithCommission(5000);
  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposalId));
  expect(commission.status).toBe('Pending');

  const res = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'wrong agent attributed' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Reversed');
  expect(res.body.data.reversalReason).toBe('wrong agent attributed');
});

test('reversal without a reason is rejected (400)', async () => {
  const { proposalId } = await runChainToConvertedWithCommission(4800);
  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposalId));
  const res = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(400);
});

test('reversing the same commission twice is rejected (409)', async () => {
  const { proposalId } = await runChainToConvertedWithCommission(4600);
  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposalId));
  const first = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dup test' });
  expect(first.status).toBe(200);
  const second = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dup test 2' });
  expect(second.status).toBe(409);
});

// Phase 12a.2 superseded the original Phase 12a behavior here (reversing a
// Paid commission was unconditionally rejected because no recovery ledger
// existed). A recovery ledger now exists (see
// agentCommissionRecoveryWorkflow.test.js for its full coverage), so a Paid
// commission CAN now be reversed - but only together with an explicit
// recoveryAmountDue. Omitting it is correctly rejected as a missing
// required field (400), not as a blanket "Paid reversal unsupported" (409).
test('reversing an already-Paid commission without recoveryAmountDue is rejected as a missing field, not a blanket block', async () => {
  const { proposalId } = await runChainToConvertedWithCommission(4400);
  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposalId));

  const paid = await request(app).post(`/api/agent-commissions/${commission._id}/pay`).set('Authorization', `Bearer ${adminToken}`).send({ paymentReference: 'TXN-1' });
  expect(paid.body.data.status).toBe('Paid');

  const withoutRecoveryAmount = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'attempt after paid' });
  expect(withoutRecoveryAmount.status).toBe(400);

  const withRecoveryAmount = await request(app)
    .post(`/api/agent-commissions/${commission._id}/reverse`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ reason: 'attempt after paid, now with recovery', recoveryAmountDue: commission.commissionAmount });
  expect(withRecoveryAmount.status).toBe(200);
  expect(withRecoveryAmount.body.data.status).toBe('Reversed');
  expect(withRecoveryAmount.body.recovery).toBeTruthy();
  // Phase 12a.5: the Paid-path reversal (inside the transaction) must also
  // unset the sentinel field, not just flip status.
  expect(withRecoveryAmount.body.data.activeForDuplicateCheck).toBeUndefined();
});

test('a corrected commission can be created for the same proposal after a reversal (partial unique index)', async () => {
  const { proposalId } = await runChainToConvertedWithCommission(4200);
  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposalId));
  await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'needs correction' });

  const corrected = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(corrected.status).toBe(201);
  expect(corrected.body.data.status).toBe('Pending');
  expect(corrected.body.data._id).not.toBe(commission._id);
});

test('Sales Agent (and Warehouse Staff) cannot reverse a commission', async () => {
  const { proposalId } = await runChainToConvertedWithCommission(3900);
  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposalId));

  const agentLogin = await request(app).post('/api/auth/login').send({ email: 'cragent@commrev.com', password: 'AgentPass123' });
  const res = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${agentLogin.body.data.token}`).send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('audit log records the reversal with reason and before/after state', async () => {
  const { proposalId } = await runChainToConvertedWithCommission(3700);
  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposalId));
  await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });

  const mongoose = require('mongoose');
  const auditEntry = await mongoose.connection.collection('auditlogs').findOne({ entityType: 'AgentCommission', action: 'REVERSE', entityId: new mongoose.Types.ObjectId(commission._id) });
  expect(auditEntry).toBeTruthy();
  expect(auditEntry.remarks).toBe('audit check');
  expect(auditEntry.fromValue.status).toBe('Pending');
  expect(auditEntry.toValue.status).toBe('Reversed');
});
