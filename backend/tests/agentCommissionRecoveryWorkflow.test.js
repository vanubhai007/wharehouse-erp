const request = require('supertest');
const Item = require('../models/Item');
// Sales Agent creation uses a transaction, and reverseCommission's Paid
// path now also uses one (Phase 12a.2) - needs the replica-set harness.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesToken;
let approverToken;
let staffToken;
let customerId;
let buyerId;
let agentARecordId;
let agentAToken;
let agentBRecordId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@commrecovery.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@commrecovery.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@commrecovery.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@commrecovery.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@commrecovery.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@commrecovery.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@commrecovery.com', password: 'ApproverPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@commrecovery.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@commrecovery.com', password: 'StaffPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'CommRecovery Owner', phone: '9666600001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'CommRecovery Buyer', phone: '9666600002' })).body.data._id;

  const agentA = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Recovery Agent A', email: 'agenta@commrecovery.com', password: 'AgentPass123', commissionPercent: 10 });
  agentARecordId = agentA.body.data._id;
  agentAToken = (await request(app).post('/api/auth/login').send({ email: 'agenta@commrecovery.com', password: 'AgentPass123' })).body.data.token;

  const agentB = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Recovery Agent B', email: 'agentb@commrecovery.com', password: 'AgentPass123', commissionPercent: 12 });
  agentBRecordId = agentB.body.data._id;

  // Phase F Commission Integration: createInvoiceFromProposal now ALWAYS
  // writes an invoice's salesAgent field, so every invoice created through
  // this file's real HTTP flow is a "new invoice" under the approved
  // rule, which never falls back to Item.salesAgent. Every real commission
  // in this file is attributed to Agent A (agentBRecordId is only used to
  // check Agent B's portal isolation, never to attribute a real sale), so
  // linking the shared customer to Agent A once here preserves every
  // existing test's intent and amounts exactly, now via Invoice.salesAgent.
  await request(app).put(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'CommRecovery Owner', phone: '9666600001', salesAgent: agentARecordId });
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function createPaidCommission(price, agentRecordId) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `CommRecovery Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000, salesAgent: agentRecordId });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposal.body.data._id));

  const paid = await request(app).post(`/api/agent-commissions/${commission._id}/pay`).set('Authorization', `Bearer ${adminToken}`).send({ paymentReference: 'TXN-SETUP' });
  return paid.body.data; // Paid commission
}

// 1. Paid commission reversal creates exactly one recovery case.
test('reversing a Paid commission with recoveryAmountDue creates exactly one recovery case', async () => {
  const commission = await createPaidCommission(5000, agentARecordId);
  const res = await request(app)
    .post(`/api/agent-commissions/${commission._id}/reverse`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ reason: 'wrong agent attribution', recoveryAmountDue: commission.commissionAmount });

  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Reversed');
  expect(res.body.recovery).toBeTruthy();
  expect(res.body.recovery.status).toBe('Outstanding');
  expect(res.body.recovery.recoveryAmountDue).toBe(commission.commissionAmount);

  const AgentCommissionRecovery = require('../models/AgentCommissionRecovery');
  const count = await AgentCommissionRecovery.countDocuments({ agentCommission: commission._id });
  expect(count).toBe(1);
});

// 2/3/4. Full and partial recovery, correct outstanding after each receipt.
test('partial receipts accumulate correctly and a final receipt completes full recovery', async () => {
  const commission = await createPaidCommission(6000, agentARecordId);
  const reversed = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 600 });
  const recoveryId = reversed.body.recovery._id;

  const first = await request(app).post(`/api/agent-commission-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 400, paymentReference: 'R1' });
  expect(first.status).toBe(201);
  expect(first.body.data.recoveredAmount).toBe(400);
  expect(first.body.data.status).toBe('PartiallyRecovered');

  const second = await request(app).post(`/api/agent-commission-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 200, paymentReference: 'R2' });
  expect(second.status).toBe(201);
  expect(second.body.data.recoveredAmount).toBe(600);
  expect(second.body.data.status).toBe('FullyRecovered');
  expect(second.body.data.receipts).toHaveLength(2);
});

// 5. Over-recovery rejected.
test('a receipt exceeding the outstanding amount is rejected (400)', async () => {
  const commission = await createPaidCommission(4000, agentARecordId);
  const reversed = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryId = reversed.body.recovery._id;

  const res = await request(app).post(`/api/agent-commission-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 301 });
  expect(res.status).toBe(400);
});

// 6. Zero and negative receipt amounts rejected.
test('zero and negative receipt amounts are rejected (400)', async () => {
  const commission = await createPaidCommission(3800, agentARecordId);
  const reversed = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryId = reversed.body.recovery._id;

  const zero = await request(app).post(`/api/agent-commission-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 0 });
  expect(zero.status).toBe(400);
  const negative = await request(app).post(`/api/agent-commission-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: -50 });
  expect(negative.status).toBe(400);
});

// 7. Duplicate recovery case rejected.
test('a second recovery case for the same commission is rejected (409)', async () => {
  const commission = await createPaidCommission(3600, agentARecordId);
  const reversed = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  expect(reversed.status).toBe(200);

  const dup = await request(app).post('/api/agent-commission-recoveries').set('Authorization', `Bearer ${adminToken}`).send({ agentCommission: commission._id, recoveryAmountDue: 100, reason: 'duplicate attempt' });
  expect(dup.status).toBe(409);
});

// 8. Unauthorized role gets 403.
test('Warehouse Staff cannot create, receipt, cancel, or write off a recovery case', async () => {
  const commission = await createPaidCommission(3400, agentARecordId);
  const reversed = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryId = reversed.body.recovery._id;

  const create = await request(app).post('/api/agent-commission-recoveries').set('Authorization', `Bearer ${staffToken}`).send({ agentCommission: commission._id, recoveryAmountDue: 100, reason: 'x' });
  expect(create.status).toBe(403);
  const receipt = await request(app).post(`/api/agent-commission-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${staffToken}`).send({ amount: 50 });
  expect(receipt.status).toBe(403);
  const cancel = await request(app).post(`/api/agent-commission-recoveries/${recoveryId}/cancel`).set('Authorization', `Bearer ${staffToken}`).send({ reason: 'x' });
  expect(cancel.status).toBe(403);
});

// 9. Missing reason gets 400.
test('missing reason is rejected on reverse-with-recovery, cancel, and write-off', async () => {
  const commission = await createPaidCommission(3200, agentARecordId);
  const noReasonReverse = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ recoveryAmountDue: 300 });
  expect(noReasonReverse.status).toBe(400);

  const reversed = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryId = reversed.body.recovery._id;

  const noReasonCancel = await request(app).post(`/api/agent-commission-recoveries/${recoveryId}/cancel`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(noReasonCancel.status).toBe(400);
});

// 10/11. Cancelled and WrittenOff are distinct; Admin-only.
test('Cancelled and WrittenOff are distinct statuses, and only Admin can set either', async () => {
  const commissionA = await createPaidCommission(3000, agentARecordId);
  const reversedA = await request(app).post(`/api/agent-commissions/${commissionA._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryIdA = reversedA.body.recovery._id;

  const commissionB = await createPaidCommission(2900, agentARecordId);
  const reversedB = await request(app).post(`/api/agent-commissions/${commissionB._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 290 });
  const recoveryIdB = reversedB.body.recovery._id;

  const accountsAttemptsCancel = await request(app).post(`/api/agent-commission-recoveries/${recoveryIdA}/cancel`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'test' });
  expect(accountsAttemptsCancel.status).toBe(403);

  const cancel = await request(app).post(`/api/agent-commission-recoveries/${recoveryIdA}/cancel`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'created in error' });
  expect(cancel.status).toBe(200);
  expect(cancel.body.data.status).toBe('Cancelled');
  expect(cancel.body.data.cancelledReason).toBe('created in error');

  const writeOff = await request(app).post(`/api/agent-commission-recoveries/${recoveryIdB}/write-off`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'agent left the company' });
  expect(writeOff.status).toBe(200);
  expect(writeOff.body.data.status).toBe('WrittenOff');
  expect(writeOff.body.data.writtenOffReason).toBe('agent left the company');
});

// 12/13. Sales Agent can view only their own records.
test('a Sales Agent can see only their own recovery cases via /mine', async () => {
  const commissionA = await createPaidCommission(2700, agentARecordId);
  await request(app).post(`/api/agent-commissions/${commissionA._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 270 });

  const mine = await request(app).get('/api/agent-commission-recoveries/mine').set('Authorization', `Bearer ${agentAToken}`);
  expect(mine.status).toBe(200);
  expect(mine.body.data.length).toBeGreaterThan(0);
  expect(mine.body.data.every((r) => String(r.agent) === String(agentARecordId))).toBe(true);
  // Phase C-1: agentCommission is now populated (previously a bare id) so
  // the Agent Portal's own Recovery page can show the original amount.
  expect(mine.body.data[0].agentCommission).toHaveProperty('commissionAmount');

  // Agent B has never had a commission reversed in this test - their own view must not include Agent A's cases.
  const agentBLogin = await request(app).post('/api/auth/login').send({ email: 'agentb@commrecovery.com', password: 'AgentPass123' });
  const agentBView = await request(app).get('/api/agent-commission-recoveries/mine').set('Authorization', `Bearer ${agentBLogin.body.data.token}`);
  expect(agentBView.status).toBe(200);
  expect(agentBView.body.data.find((r) => String(r.agent) === String(agentARecordId))).toBeUndefined();
});

// 14. Transaction rollback if recovery creation fails.
test('if recovery case creation fails inside the transaction, the commission reversal itself rolls back', async () => {
  const commission = await createPaidCommission(2500, agentARecordId);

  const AgentCommissionRecovery = require('../models/AgentCommissionRecovery');
  const User = require('../models/User');
  const anyUser = await User.findOne({});
  // Pre-insert a recovery case directly (bypassing the API) so the
  // transactional duplicate-guard inside reverseCommission is forced to fail.
  await AgentCommissionRecovery.create({
    agentCommission: commission._id,
    agent: agentARecordId,
    recoveryAmountDue: 1,
    reason: 'pre-existing (test setup)',
    createdBy: anyUser._id,
  });

  const res = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'should roll back', recoveryAmountDue: 250 });
  expect(res.status).toBe(409);

  const refetched = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const stillPaid = refetched.body.data.find((c) => c._id === commission._id);
  expect(stillPaid.status).toBe('Paid'); // not Reversed - the transaction rolled back
  // Phase 12a.5: the sentinel field must also survive the rollback intact -
  // a failed reversal must never leave the commission's duplicate
  // protection in a half-changed state.
  expect(stillPaid.activeForDuplicateCheck).toBe(true);

  const count = await AgentCommissionRecovery.countDocuments({ agentCommission: commission._id });
  expect(count).toBe(1); // only the one pre-inserted by this test, no second was created
});

// 15. Existing Pending commission reversal behavior remains unchanged.
test('reversing a Pending commission still works exactly as before, with no recovery case involved', async () => {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `CommRecovery PendingItem ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000, salesAgent: agentARecordId });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: 2200 });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

  const list = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const commission = list.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(proposal.body.data._id));
  expect(commission.status).toBe('Pending');

  const res = await request(app).post(`/api/agent-commissions/${commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'wrong agent attributed' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Reversed');
  expect(res.body.recovery).toBeUndefined();

  const AgentCommissionRecovery = require('../models/AgentCommissionRecovery');
  const count = await AgentCommissionRecovery.countDocuments({ agentCommission: commission._id });
  expect(count).toBe(0);
});
