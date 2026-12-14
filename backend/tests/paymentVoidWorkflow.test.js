// Needs real multi-document transactions (Payment + Invoice +
// BuyerAdvanceLedgerEntry + Buyer.advanceBalance all reversed together),
// which a standalone mongod does not support - same reason
// paymentOverpayment.test.js uses its own replica-set harness instead of
// the shared testUtils.js.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || 'test-reset-secret';
process.env.JWT_EXPIRES_IN = '1h';

const request = require('supertest');
const Item = require('../models/Item');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

let replset;
let app;
let adminToken;
let accountsToken;
let salesToken;
let customerId;
let buyerId;

async function createInvoice(amount) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `Void Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app)
    .post('/api/sale-proposals')
    .set('Authorization', `Bearer ${salesToken}`)
    .send({ item: item.body.data._id, buyer: buyerId, proposedPrice: amount });
  const submit = await request(app)
    .post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`)
    .set('Authorization', `Bearer ${salesToken}`);
  await request(app)
    .post(`/api/approvals/${submit.body.data.approval._id}/decide`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ decision: 'Approved', remarks: 'ok' });
  const invoice = await request(app)
    .post('/api/invoices/from-proposal')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ saleProposal: proposal.body.data._id });
  return invoice.body.data;
}

beforeAll(async () => {
  replset = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replset.getUri(), { dbName: 'hrwarehouse_test_txn' });

  // Phase D-2: this file bypasses testUtilsTransactional.js entirely (see
  // the header comment), so it never gets that shared harness's automatic
  // RolePermission seeding either - without this, every migrated route
  // would 403 by default in this file's own isolated database.
  const RolePermission = require('../models/RolePermission');
  const { PERMISSION_ROLES } = require('../config/constants');
  const { buildModulesForRole } = require('../scripts/seedRolePermissions');
  await RolePermission.insertMany(PERMISSION_ROLES.map((role) => ({ role, modules: buildModulesForRole(role) })));

  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@paymentvoid.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@paymentvoid.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@paymentvoid.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@paymentvoid.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@paymentvoid.com', password: 'SalesPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Void Owner', phone: '9222200001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Void Buyer', phone: '9222200002' })).body.data._id;
}, 120000);

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await replset.stop();
});

test('Admin can void a full-payment and the invoice reverts to Unpaid', async () => {
  const invoice = await createInvoice(5000);
  const payment = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: invoice._id, direction: 'Receivable', amount: invoice.grandTotal });

  const res = await request(app)
    .post(`/api/payments/${payment.body.data._id}/void`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ reason: 'Recorded against the wrong invoice' });

  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Void');
  expect(res.body.data.voidReason).toBe('Recorded against the wrong invoice');
  expect(res.body.invoiceAfter.amountPaid).toBe(0);
  expect(res.body.invoiceAfter.paymentStatus).toBe('Unpaid');

  const refreshedInvoice = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(refreshedInvoice.body.data.amountPaid).toBe(0);
  expect(refreshedInvoice.body.data.paymentStatus).toBe('Unpaid');
});

test('Accounts role (not Admin) cannot void a payment', async () => {
  const invoice = await createInvoice(1500);
  const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ invoice: invoice._id, direction: 'Receivable', amount: 1500 });

  const res = await request(app)
    .post(`/api/payments/${payment.body.data._id}/void`)
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('voiding without a reason is rejected (400)', async () => {
  const invoice = await createInvoice(1200);
  const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ invoice: invoice._id, direction: 'Receivable', amount: 1200 });

  const res = await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(400);
});

test('voiding the same payment twice is rejected (409)', async () => {
  const invoice = await createInvoice(900);
  const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ invoice: invoice._id, direction: 'Receivable', amount: 900 });

  const first = await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dup test' });
  expect(first.status).toBe(200);

  const second = await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dup test again' });
  expect(second.status).toBe(409);
});

test('voiding a partial payment leaves the invoice correctly Unpaid (not negative)', async () => {
  const invoice = await createInvoice(6000);
  const partial = 2500;
  const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ invoice: invoice._id, direction: 'Receivable', amount: partial });

  const before = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(before.body.data.paymentStatus).toBe('Partially Paid');

  const res = await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'wrong amount entered' });
  expect(res.status).toBe(200);
  expect(res.body.invoiceAfter.amountPaid).toBe(0);
  expect(res.body.invoiceAfter.paymentStatus).toBe('Unpaid');
});

test('voiding an overpaid payment reverses the invoice AND creates a matching ledger Debit reversal, keeping Buyer.advanceBalance correct', async () => {
  const invoice = await createInvoice(4000);
  const excess = 600;
  const payment = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: invoice._id, direction: 'Receivable', amount: invoice.grandTotal + excess });
  expect(payment.body.advanceLedgerEntry.amount).toBe(excess);

  const ledgerBefore = await request(app).get(`/api/buyer-advance-ledger/${buyerId}`).set('Authorization', `Bearer ${accountsToken}`);
  expect(ledgerBefore.body.data.advanceBalance).toBe(excess);

  const res = await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'overpayment void test' });
  expect(res.status).toBe(200);
  expect(res.body.ledgerReversalEntry).toBeTruthy();
  expect(res.body.ledgerReversalEntry.type).toBe('Debit');
  expect(res.body.ledgerReversalEntry.reason).toBe('Reversal');
  expect(res.body.ledgerReversalEntry.amount).toBe(excess);
  expect(res.body.invoiceAfter.amountPaid).toBe(0);
  expect(res.body.invoiceAfter.paymentStatus).toBe('Unpaid');

  const ledgerAfter = await request(app).get(`/api/buyer-advance-ledger/${buyerId}`).set('Authorization', `Bearer ${accountsToken}`);
  expect(ledgerAfter.body.data.advanceBalance).toBe(0);
});

test('voiding is rejected (not silently assumed recovered) if the advance it created was already refunded out', async () => {
  const invoice = await createInvoice(3000);
  const excess = 400;
  const payment = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: invoice._id, direction: 'Receivable', amount: invoice.grandTotal + excess });

  // The buyer is refunded this advance before anyone tries to void the payment.
  const refundRes = await request(app)
    .post(`/api/buyer-advance-ledger/${buyerId}/refund`)
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ originInvoice: invoice._id, amount: excess, notes: 'refunded already' });
  expect(refundRes.status).toBe(201);

  const voidRes = await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test after refund' });
  expect(voidRes.status).toBe(409);

  // Nothing should have changed - the payment is still Active, the invoice untouched.
  const paymentCheck = await mongoose.connection.collection('payments').findOne({ _id: new mongoose.Types.ObjectId(payment.body.data._id) });
  expect(paymentCheck.status).toBe('Active');
});

test('audit log records the void action with reason and before/after state', async () => {
  const invoice = await createInvoice(800);
  const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ invoice: invoice._id, direction: 'Receivable', amount: 800 });
  await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'audit check' });

  const auditEntry = await mongoose.connection.collection('auditlogs').findOne({ entityType: 'Payment', action: 'VOID', entityId: new mongoose.Types.ObjectId(payment.body.data._id) });
  expect(auditEntry).toBeTruthy();
  expect(auditEntry.remarks).toBe('audit check');
  expect(auditEntry.toValue.reason).toBe('audit check');
  expect(auditEntry.fromValue.status).toBe('Active');
});

// Phase U (T-01 fix): createPayment no longer spreads req.body directly into
// Payment.create - status/voidReason/voidedBy/voidedAt must never be
// settable at creation, regardless of what a direct API caller sends. The
// dedicated voidPayment endpoint above remains the only way to void a
// payment, and every one of its own tests (unchanged, all still passing)
// already proves that workflow itself is untouched by this fix.
describe('Phase U (T-01): payment creation rejects mass-assignment of protected fields', () => {
  test('1/2. normal valid payment creation still works and defaults to Active', async () => {
    const invoice = await createInvoice(1000);
    const res = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 1000, mode: 'UPI', referenceNumber: 'REF-OK-1', notes: 'normal payment' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('Active');
    expect(res.body.data.mode).toBe('UPI');
    expect(res.body.data.referenceNumber).toBe('REF-OK-1');
    expect(res.body.data.voidReason).toBeUndefined();
    expect(res.body.data.voidedBy).toBeUndefined();
    expect(res.body.data.voidedAt).toBeUndefined();
  });

  test('3. supplying status: "Void" in the creation request cannot create a Void payment', async () => {
    const invoice = await createInvoice(1100);
    const res = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 1100, status: 'Void' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('Active');

    const stored = await mongoose.connection.collection('payments').findOne({ _id: new mongoose.Types.ObjectId(res.body.data._id) });
    expect(stored.status).toBe('Active');
  });

  test('4. supplying voidReason at creation cannot bypass the void workflow', async () => {
    const invoice = await createInvoice(1200);
    const res = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 1200, voidReason: 'injected reason' });
    expect(res.status).toBe(201);
    expect(res.body.data.voidReason).toBeUndefined();
    expect(res.body.data.status).toBe('Active');
  });

  test('5. supplying voidedBy at creation cannot set the actor', async () => {
    const invoice = await createInvoice(1300);
    const res = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 1300, voidedBy: new mongoose.Types.ObjectId().toString() });
    expect(res.status).toBe(201);
    expect(res.body.data.voidedBy).toBeUndefined();
  });

  test('6. supplying voidedAt at creation cannot set the timestamp', async () => {
    const invoice = await createInvoice(1400);
    const res = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 1400, voidedAt: '2020-01-01T00:00:00.000Z' });
    expect(res.status).toBe(201);
    expect(res.body.data.voidedAt).toBeUndefined();
  });

  test('7. invoice balance updates remain correct even when the request also tries to inject protected fields', async () => {
    const invoice = await createInvoice(2000);
    const res = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 2000, status: 'Void', voidedAt: '2020-01-01T00:00:00.000Z' });
    expect(res.status).toBe(201);

    const refreshedInvoice = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(refreshedInvoice.body.data.amountPaid).toBe(2000);
    expect(refreshedInvoice.body.data.paymentStatus).toBe('Paid');
  });

  test('8. Buyer Advance Ledger behavior remains correct for an overpayment, even with an injected status field', async () => {
    const invoice = await createInvoice(3000);
    const excess = 250;
    const res = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: invoice.grandTotal + excess, status: 'Void' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('Active'); // never actually Void, despite the request
    expect(res.body.advanceLedgerEntry.amount).toBe(excess);

    const ledger = await request(app).get(`/api/buyer-advance-ledger/${buyerId}`).set('Authorization', `Bearer ${accountsToken}`);
    expect(ledger.body.data.advanceBalance).toBeGreaterThanOrEqual(excess);
  });

  test('10. existing dedupe/idempotency behavior is unchanged by the fix', async () => {
    const invoice = await createInvoice(1700);
    const body = { invoice: invoice._id, direction: 'Receivable', amount: 1700, referenceNumber: 'DEDUPE-T01' };
    const first = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send(body);
    expect(first.status).toBe(201);

    const duplicate = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send(body);
    expect(duplicate.status).toBe(409);

    const forced = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ ...body, force: true, notes: 'intentional duplicate for T-01 regression' });
    expect(forced.status).toBe(201);
  });

  test('11. the API response structure is unchanged by the fix (success/data/advanceLedgerEntry)', async () => {
    const invoice = await createInvoice(900);
    const res = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 900 });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(['advanceLedgerEntry', 'data', 'success']);
    expect(res.body.success).toBe(true);
    expect(res.body.data.amount).toBe(900);
    expect(res.body.advanceLedgerEntry).toBeNull();
  });
});
