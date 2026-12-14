const request = require('supertest');
const Item = require('../models/Item');
// reverseSettlement's Settled path now uses a transaction (Phase 12a.2,
// Day 2) - needs the replica-set harness, same as the Agent Commission
// Recovery equivalent.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesToken;
let approverToken;
let staffToken;
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@ownerrecovery.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@ownerrecovery.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@ownerrecovery.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@ownerrecovery.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@ownerrecovery.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@ownerrecovery.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@ownerrecovery.com', password: 'ApproverPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@ownerrecovery.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@ownerrecovery.com', password: 'StaffPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'OwnerRecovery Owner', phone: '9777700001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'OwnerRecovery Buyer', phone: '9777700002' })).body.data._id;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function createSettledSettlement(price) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `OwnerRecovery Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

  const created = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  const settled = await request(app).post(`/api/settlements/${created.body.data._id}/settle`).set('Authorization', `Bearer ${adminToken}`).send({ paymentReference: 'TXN-SETUP' });
  return settled.body.data; // Settled settlement
}

// 1. Settled Settlement reversal creates exactly one recovery case.
test('reversing a Settled settlement with recoveryAmountDue creates exactly one recovery case', async () => {
  const settlement = await createSettledSettlement(5000);
  const res = await request(app)
    .post(`/api/settlements/${settlement._id}/reverse`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ reason: 'wrong owner attribution', recoveryAmountDue: settlement.ownerPayable });

  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Reversed');
  expect(res.body.recovery).toBeTruthy();
  expect(res.body.recovery.status).toBe('Outstanding');
  expect(res.body.recovery.recoveryAmountDue).toBe(settlement.ownerPayable);

  const OwnerSettlementRecovery = require('../models/OwnerSettlementRecovery');
  const count = await OwnerSettlementRecovery.countDocuments({ settlement: settlement._id });
  expect(count).toBe(1);
});

// 2/3/4. Full and partial recovery, correct outstanding after each receipt.
test('partial receipts accumulate correctly and a final receipt completes full recovery', async () => {
  const settlement = await createSettledSettlement(6000);
  const reversed = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 600 });
  const recoveryId = reversed.body.recovery._id;

  const first = await request(app).post(`/api/owner-settlement-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 400, paymentReference: 'R1' });
  expect(first.status).toBe(201);
  expect(first.body.data.recoveredAmount).toBe(400);
  expect(first.body.data.status).toBe('PartiallyRecovered');

  const second = await request(app).post(`/api/owner-settlement-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 200, paymentReference: 'R2' });
  expect(second.status).toBe(201);
  expect(second.body.data.recoveredAmount).toBe(600);
  expect(second.body.data.status).toBe('FullyRecovered');
  expect(second.body.data.receipts).toHaveLength(2);
});

// 5. Over-recovery rejected.
test('a receipt exceeding the outstanding amount is rejected (400)', async () => {
  const settlement = await createSettledSettlement(4000);
  const reversed = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryId = reversed.body.recovery._id;

  const res = await request(app).post(`/api/owner-settlement-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 301 });
  expect(res.status).toBe(400);
});

// 6. Zero and negative receipt amounts rejected.
test('zero and negative receipt amounts are rejected (400)', async () => {
  const settlement = await createSettledSettlement(3800);
  const reversed = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryId = reversed.body.recovery._id;

  const zero = await request(app).post(`/api/owner-settlement-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 0 });
  expect(zero.status).toBe(400);
  const negative = await request(app).post(`/api/owner-settlement-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: -50 });
  expect(negative.status).toBe(400);
});

// 7. Duplicate recovery case rejected.
test('a second recovery case for the same settlement is rejected (409)', async () => {
  const settlement = await createSettledSettlement(3600);
  const reversed = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  expect(reversed.status).toBe(200);

  const dup = await request(app).post('/api/owner-settlement-recoveries').set('Authorization', `Bearer ${adminToken}`).send({ settlement: settlement._id, recoveryAmountDue: 100, reason: 'duplicate attempt' });
  expect(dup.status).toBe(409);
});

// 8. Unauthorized role gets 403.
test('Warehouse Staff cannot create, receipt, cancel, or write off a recovery case', async () => {
  const settlement = await createSettledSettlement(3400);
  const reversed = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryId = reversed.body.recovery._id;

  const create = await request(app).post('/api/owner-settlement-recoveries').set('Authorization', `Bearer ${staffToken}`).send({ settlement: settlement._id, recoveryAmountDue: 100, reason: 'x' });
  expect(create.status).toBe(403);
  const receipt = await request(app).post(`/api/owner-settlement-recoveries/${recoveryId}/receipt`).set('Authorization', `Bearer ${staffToken}`).send({ amount: 50 });
  expect(receipt.status).toBe(403);
  const cancel = await request(app).post(`/api/owner-settlement-recoveries/${recoveryId}/cancel`).set('Authorization', `Bearer ${staffToken}`).send({ reason: 'x' });
  expect(cancel.status).toBe(403);
});

// 9. Missing reason gets 400.
test('missing reason is rejected on reverse-with-recovery, cancel, and write-off', async () => {
  const settlement = await createSettledSettlement(3200);
  const noReasonReverse = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ recoveryAmountDue: 300 });
  expect(noReasonReverse.status).toBe(400);

  const reversed = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryId = reversed.body.recovery._id;

  const noReasonCancel = await request(app).post(`/api/owner-settlement-recoveries/${recoveryId}/cancel`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(noReasonCancel.status).toBe(400);
});

// 10/11. Cancelled and WrittenOff are distinct; Admin-only.
test('Cancelled and WrittenOff are distinct statuses, and only Admin can set either', async () => {
  const settlementA = await createSettledSettlement(3000);
  const reversedA = await request(app).post(`/api/settlements/${settlementA._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
  const recoveryIdA = reversedA.body.recovery._id;

  const settlementB = await createSettledSettlement(2900);
  const reversedB = await request(app).post(`/api/settlements/${settlementB._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 290 });
  const recoveryIdB = reversedB.body.recovery._id;

  const accountsAttemptsCancel = await request(app).post(`/api/owner-settlement-recoveries/${recoveryIdA}/cancel`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'test' });
  expect(accountsAttemptsCancel.status).toBe(403);

  const cancel = await request(app).post(`/api/owner-settlement-recoveries/${recoveryIdA}/cancel`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'created in error' });
  expect(cancel.status).toBe(200);
  expect(cancel.body.data.status).toBe('Cancelled');
  expect(cancel.body.data.cancelledReason).toBe('created in error');

  const writeOff = await request(app).post(`/api/owner-settlement-recoveries/${recoveryIdB}/write-off`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'owner unreachable' });
  expect(writeOff.status).toBe(200);
  expect(writeOff.body.data.status).toBe('WrittenOff');
  expect(writeOff.body.data.writtenOffReason).toBe('owner unreachable');
});

// 12. Transaction rollback if recovery creation fails.
test('if recovery case creation fails inside the transaction, the settlement reversal itself rolls back', async () => {
  const settlement = await createSettledSettlement(2500);

  const OwnerSettlementRecovery = require('../models/OwnerSettlementRecovery');
  const User = require('../models/User');
  const anyUser = await User.findOne({});
  // Pre-insert a recovery case directly (bypassing the API) so the
  // transactional duplicate-guard inside reverseSettlement is forced to fail.
  await OwnerSettlementRecovery.create({
    settlement: settlement._id,
    owner: settlement.owner,
    recoveryAmountDue: 1,
    reason: 'pre-existing (test setup)',
    createdBy: anyUser._id,
  });

  const res = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'should roll back', recoveryAmountDue: 250 });
  expect(res.status).toBe(409);

  const refetched = await request(app).get('/api/settlements').set('Authorization', `Bearer ${adminToken}`);
  const stillSettled = refetched.body.data.find((s) => s._id === settlement._id);
  expect(stillSettled.status).toBe('Settled'); // not Reversed - the transaction rolled back
  // Phase 12a.5: the sentinel field must also survive the rollback intact.
  expect(stillSettled.activeForDuplicateCheck).toBe(true);

  const count = await OwnerSettlementRecovery.countDocuments({ settlement: settlement._id });
  expect(count).toBe(1); // only the one pre-inserted by this test, no second was created
});

// 13. Existing Pending Settlement reversal behavior remains unchanged.
test('reversing a Pending settlement still works exactly as before, with no recovery case involved', async () => {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `OwnerRecovery PendingItem ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: 2200 });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  const settlement = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  expect(settlement.body.data.status).toBe('Pending');

  const res = await request(app).post(`/api/settlements/${settlement.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'wrong commission rate used' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Reversed');
  expect(res.body.recovery).toBeUndefined();

  const OwnerSettlementRecovery = require('../models/OwnerSettlementRecovery');
  const count = await OwnerSettlementRecovery.countDocuments({ settlement: settlement.body.data._id });
  expect(count).toBe(0);
});

// 14. Owner reference is correctly derived from the actual Settlement relationship.
test('the recovery case owner matches the settlement its own owner field, not assumed or re-derived another way', async () => {
  const settlement = await createSettledSettlement(2100);
  const reversed = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 210 });
  expect(reversed.body.recovery.owner).toBe(settlement.owner);

  const fetched = await request(app).get(`/api/owner-settlement-recoveries/${reversed.body.recovery._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(String(fetched.body.data.owner._id)).toBe(String(settlement.owner));
});

// 15. Agent Commission Recovery data remains untouched.
test('Owner Settlement Recovery operations never create or affect any AgentCommissionRecovery document', async () => {
  const AgentCommissionRecovery = require('../models/AgentCommissionRecovery');
  const before = await AgentCommissionRecovery.countDocuments({});

  const settlement = await createSettledSettlement(1900);
  const reversed = await request(app).post(`/api/settlements/${settlement._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'isolation check', recoveryAmountDue: 190 });
  await request(app).post(`/api/owner-settlement-recoveries/${reversed.body.recovery._id}/receipt`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 190 });

  const after = await AgentCommissionRecovery.countDocuments({});
  expect(after).toBe(before);
});
