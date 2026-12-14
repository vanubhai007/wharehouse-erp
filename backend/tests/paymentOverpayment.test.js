// This file needs real multi-document transactions (Payment + Invoice +
// BuyerAdvanceLedgerEntry + Buyer.advanceBalance all-or-nothing), which a
// standalone mongod does not support. It therefore does NOT use the shared
// testUtils.js helper (which starts a standalone MongoMemoryServer, reused by
// all other test files) - it starts its own single-node in-memory replica
// set instead, scoped entirely to this file.
// testUtils.js normally sets these as a side effect of being required by
// every other test file. This file doesn't use testUtils.js's startTestDb
// (see the comment above), so the same environment setup is replicated here.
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
    .send({ name: `Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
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
  // (e.g. POST /api/customers below) would 403 by default in this file's
  // own isolated database.
  const RolePermission = require('../models/RolePermission');
  const { PERMISSION_ROLES } = require('../config/constants');
  const { buildModulesForRole } = require('../scripts/seedRolePermissions');
  await RolePermission.insertMany(PERMISSION_ROLES.map((role) => ({ role, modules: buildModulesForRole(role) })));

  app = require('../app');

  const admin = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Admin', email: 'admin@overpay.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@overpay.com', password: 'AccountsPass123', role: 'Accounts' });
  const accountsLogin = await request(app).post('/api/auth/login').send({ email: 'accounts@overpay.com', password: 'AccountsPass123' });
  accountsToken = accountsLogin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@overpay.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  const salesLogin = await request(app).post('/api/auth/login').send({ email: 'sales@overpay.com', password: 'SalesPass123' });
  salesToken = salesLogin.body.data.token;

  const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Overpay Owner', phone: '9333333333' });
  customerId = customer.body.data._id;

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Overpay Buyer', phone: '9444444444' });
  buyerId = buyer.body.data._id;
}, 120000);

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await replset.stop();
});

test('an exact payment pays the invoice in full with no advance created', async () => {
  const invoice = await createInvoice(5000);
  const res = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: invoice._id, direction: 'Receivable', amount: invoice.grandTotal });

  expect(res.status).toBe(201);
  expect(res.body.advanceLedgerEntry).toBeNull();

  const refreshed = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(refreshed.body.data.paymentStatus).toBe('Paid');
  expect(refreshed.body.data.amountPaid).toBe(invoice.grandTotal);
});

test('a partial payment is applied in full and leaves the invoice Partially Paid, no advance', async () => {
  const invoice = await createInvoice(6000);
  const partial = Math.round(invoice.grandTotal / 2);
  const res = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: invoice._id, direction: 'Receivable', amount: partial });

  expect(res.status).toBe(201);
  expect(res.body.advanceLedgerEntry).toBeNull();

  const refreshed = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(refreshed.body.data.paymentStatus).toBe('Partially Paid');
  expect(refreshed.body.data.amountPaid).toBe(partial);
});

test('an overpayment caps the invoice at Paid and records exactly the excess as a Buyer Advance Credit', async () => {
  const invoice = await createInvoice(4000);
  const excess = 750;
  const res = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: invoice._id, direction: 'Receivable', amount: invoice.grandTotal + excess });

  expect(res.status).toBe(201);
  expect(res.body.advanceLedgerEntry).toBeTruthy();
  expect(res.body.advanceLedgerEntry.type).toBe('Credit');
  expect(res.body.advanceLedgerEntry.reason).toBe('Overpayment');
  expect(res.body.advanceLedgerEntry.amount).toBe(excess);
  expect(res.body.advanceLedgerEntry.originInvoice.toString()).toBe(invoice._id.toString());

  const refreshedInvoice = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(refreshedInvoice.body.data.amountPaid).toBe(invoice.grandTotal); // never exceeds grandTotal
  expect(refreshedInvoice.body.data.paymentStatus).toBe('Paid');

  const ledger = await request(app).get(`/api/buyer-advance-ledger/${buyerId}`).set('Authorization', `Bearer ${accountsToken}`);
  expect(ledger.status).toBe(200);
  expect(ledger.body.data.advanceBalance).toBe(excess);
  expect(ledger.body.data.entries).toHaveLength(1);
});

test('refund correctly debits the advance and rejects over-drawing it (no negative balance)', async () => {
  const invoice = await createInvoice(3000);
  const excess = 500;
  await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: invoice._id, direction: 'Receivable', amount: invoice.grandTotal + excess });

  const tooMuch = await request(app)
    .post(`/api/buyer-advance-ledger/${buyerId}/refund`)
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ originInvoice: invoice._id, amount: excess + 1, notes: 'test over-refund' });
  expect(tooMuch.status).toBe(400);

  const okRefund = await request(app)
    .post(`/api/buyer-advance-ledger/${buyerId}/refund`)
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ originInvoice: invoice._id, amount: excess, notes: 'refunded in cash' });
  expect(okRefund.status).toBe(201);
  expect(okRefund.body.data.type).toBe('Debit');
  expect(okRefund.body.data.balanceAfter).toBe(0);

  const ledger = await request(app).get(`/api/buyer-advance-ledger/${buyerId}?invoice=${invoice._id}`).set('Authorization', `Bearer ${accountsToken}`);
  const balanceForThisInvoice = ledger.body.data.entries
    .filter((e) => e.originInvoice._id === invoice._id || e.originInvoice._id === invoice._id.toString())
    .reduce((sum, e) => sum + (e.type === 'Credit' ? e.amount : -e.amount), 0);
  expect(Math.round(balanceForThisInvoice * 100) / 100).toBe(0);
});

test('duplicate payment submissions are rejected unless forced, and forcing requires a non-empty reason', async () => {
  const invoice = await createInvoice(2000);
  const payload = { invoice: invoice._id, direction: 'Receivable', amount: 500, referenceNumber: 'REF-DUP-1' };

  const first = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send(payload);
  expect(first.status).toBe(201);

  const duplicate = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send(payload);
  expect(duplicate.status).toBe(409);

  const forcedNoReason = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ ...payload, force: true });
  expect(forcedNoReason.status).toBe(400);

  const forcedWithReason = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ ...payload, force: true, notes: 'Buyer paid the same invoice via two channels, both confirmed legitimate' });
  expect(forcedWithReason.status).toBe(201);
});

test('a Payable payment cannot be linked to a Buyer invoice (Customer/owner overpayment is explicitly blocked, not silently accepted)', async () => {
  const invoice = await createInvoice(1000);
  const res = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: invoice._id, direction: 'Payable', amount: 100 });

  expect(res.status).toBe(400);

  const refreshed = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(refreshed.body.data.amountPaid).toBe(0); // nothing was silently applied
});

test('transaction rollback: an invalid invoice reference leaves no Payment, no ledger entry, and no balance change', async () => {
  const fakeInvoiceId = new mongoose.Types.ObjectId();
  const buyerBefore = await request(app).get(`/api/buyer-advance-ledger/${buyerId}`).set('Authorization', `Bearer ${accountsToken}`);
  const balanceBefore = buyerBefore.body.data.advanceBalance;

  const res = await request(app)
    .post('/api/payments')
    .set('Authorization', `Bearer ${accountsToken}`)
    .send({ invoice: fakeInvoiceId.toString(), direction: 'Receivable', amount: 999 });
  expect(res.status).toBe(400);

  const byDedupe = await mongoose.connection.collection('payments').findOne({ amount: 999, invoice: fakeInvoiceId });
  expect(byDedupe).toBeNull(); // the Payment insert itself was rolled back, not left orphaned

  const buyerAfter = await request(app).get(`/api/buyer-advance-ledger/${buyerId}`).set('Authorization', `Bearer ${accountsToken}`);
  expect(buyerAfter.body.data.advanceBalance).toBe(balanceBefore);
});

test('Warehouse Staff and Sales/Buyer Manager cannot access the buyer advance ledger endpoints', async () => {
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@overpay.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  const staffLogin = await request(app).post('/api/auth/login').send({ email: 'staff@overpay.com', password: 'StaffPass123' });
  const staffToken = staffLogin.body.data.token;

  const staffRes = await request(app).get(`/api/buyer-advance-ledger/${buyerId}`).set('Authorization', `Bearer ${staffToken}`);
  expect(staffRes.status).toBe(403);

  const salesRes = await request(app).get(`/api/buyer-advance-ledger/${buyerId}`).set('Authorization', `Bearer ${salesToken}`);
  expect(salesRes.status).toBe(403);
});
