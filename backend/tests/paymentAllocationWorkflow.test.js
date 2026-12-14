// Phase 4: Buyer Payment Allocation - PaymentAllocation model/controller.
// Covers multiple payments, partial allocation, multiple Owners,
// over-allocation prevention (both payment-side and proposal-side),
// reallocation, audit history, duplicate prevention, concurrency, and
// legacy single-owner compatibility.
const request = require('supertest');
const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const PaymentAllocation = require('../models/PaymentAllocation');
const AuditLog = require('../models/AuditLog');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesMgrToken; // unauthorized for allocation
let customerA, customerB;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@paymentalloc.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@paymentalloc.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@paymentalloc.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales Mgr', email: 'salesmgr@paymentalloc.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesMgrToken = (await request(app).post('/api/auth/login').send({ email: 'salesmgr@paymentalloc.com', password: 'SalesPass123' })).body.data.token;

  customerA = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Owner A', phone: `9${Date.now()}`.slice(0, 10) })).body.data._id;
  customerB = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Owner B', phone: `9${Date.now() + 1}`.slice(0, 10) })).body.data._id;

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Alloc Buyer', phone: `9${Date.now()}`.slice(0, 10) });
  buyerId = buyer.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeItem(owner, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `AllocItem ${Date.now()}-${Math.random()}`, category: 'Electronics', owner, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

function recordPayment(invoiceId, amount, token = adminToken, referenceNumber) {
  return request(app).post('/api/payments').set('Authorization', `Bearer ${token}`).send({ invoice: invoiceId, direction: 'Receivable', amount, referenceNumber: referenceNumber || `REF-${Date.now()}-${Math.random()}` });
}

function allocate(body, token = accountsToken) {
  return request(app).post('/api/payment-allocations').set('Authorization', `Bearer ${token}`).send(body);
}

describe('Multi-owner Combined Invoice allocation', () => {
  test("one payment's amount can be split across multiple Owner proposals", async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 6000 }, { item: itemB._id, proposedPrice: 4000 }],
    });
    const invoiceId = invoiceRes.body.data._id;
    const [proposalA, proposalB] = invoiceRes.body.data.saleProposals;

    const payment = await recordPayment(invoiceId, 10000);
    expect(payment.status).toBe(201);

    const allocA = await allocate({ payment: payment.body.data._id, saleProposal: proposalA, amount: 6000 });
    expect(allocA.status).toBe(201);
    const allocB = await allocate({ payment: payment.body.data._id, saleProposal: proposalB, amount: 4000 });
    expect(allocB.status).toBe(201);

    const summary = await request(app).get(`/api/payment-allocations/invoice/${invoiceId}/summary`).set('Authorization', `Bearer ${adminToken}`);
    expect(summary.body.data.totalReceived).toBe(10000);
    expect(summary.body.data.totalAllocated).toBe(10000);
    expect(summary.body.data.unallocatedBalance).toBe(0);
    const rowA = summary.body.data.ownerBreakdown.find((r) => String(r.saleProposal) === proposalA);
    expect(rowA.ownerTotal).toBe(6000);
    expect(rowA.allocated).toBe(6000);
    expect(rowA.outstanding).toBe(0);
  });

  test('multiple partial payments can each be partially allocated, leaving a correct unallocated balance', async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 10000 });
    const invoiceId = invoiceRes.body.data._id;
    const proposalId = invoiceRes.body.data.saleProposal;

    const payment1 = await recordPayment(invoiceId, 4000);
    const payment2 = await recordPayment(invoiceId, 3000);

    await allocate({ payment: payment1.body.data._id, saleProposal: proposalId, amount: 2500 });
    await allocate({ payment: payment2.body.data._id, saleProposal: proposalId, amount: 1000 });

    const summary = await request(app).get(`/api/payment-allocations/invoice/${invoiceId}/summary`).set('Authorization', `Bearer ${adminToken}`);
    expect(summary.body.data.totalReceived).toBe(7000);
    expect(summary.body.data.totalAllocated).toBe(3500);
    expect(summary.body.data.unallocatedBalance).toBe(3500);
  });
});

describe('Over-allocation prevention', () => {
  test('cannot allocate more than the payment itself received, even across multiple owners', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 6000 }, { item: itemB._id, proposedPrice: 6000 }],
    });
    const invoiceId = invoiceRes.body.data._id;
    const [proposalA, proposalB] = invoiceRes.body.data.saleProposals;
    const payment = await recordPayment(invoiceId, 5000);

    await allocate({ payment: payment.body.data._id, saleProposal: proposalA, amount: 4000 });
    const overAlloc = await allocate({ payment: payment.body.data._id, saleProposal: proposalB, amount: 2000 }); // 4000+2000 > 5000
    expect(overAlloc.status).toBe(409);

    const total = await PaymentAllocation.aggregate([{ $match: { payment: new mongoose.Types.ObjectId(payment.body.data._id), status: 'Active' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
    expect(total[0].total).toBe(4000); // the rejected allocation never persisted
  });

  test("cannot allocate more than an Owner's eligible outstanding, even from multiple different payments", async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 3000 });
    const invoiceId = invoiceRes.body.data._id;
    const proposalId = invoiceRes.body.data.saleProposal;

    const payment1 = await recordPayment(invoiceId, 2000);
    const payment2 = await recordPayment(invoiceId, 2000);
    await allocate({ payment: payment1.body.data._id, saleProposal: proposalId, amount: 2000 });

    const overAlloc = await allocate({ payment: payment2.body.data._id, saleProposal: proposalId, amount: 1500 }); // 2000+1500 > 3000 owner total
    expect(overAlloc.status).toBe(409);
  });
});

describe('Reallocation (append-only, supersede-based)', () => {
  test('reallocating requires a reason, supersedes the old row, and the old+new rows never both count toward the active balance', async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 5000 });
    const invoiceId = invoiceRes.body.data._id;
    const proposalId = invoiceRes.body.data.saleProposal;
    const payment = await recordPayment(invoiceId, 5000);

    const first = await allocate({ payment: payment.body.data._id, saleProposal: proposalId, amount: 2000 });
    expect(first.status).toBe(201);

    const noReason = await allocate({ payment: payment.body.data._id, saleProposal: proposalId, amount: 3000 });
    expect(noReason.status).toBe(400);

    const realloc = await allocate({ payment: payment.body.data._id, saleProposal: proposalId, amount: 3000, reason: 'corrected the split' });
    expect(realloc.status).toBe(201);
    expect(realloc.body.data.supersedes).toBe(first.body.data._id);

    const oldRow = await PaymentAllocation.findById(first.body.data._id);
    expect(oldRow.status).toBe('Superseded');

    const activeSum = await PaymentAllocation.aggregate([{ $match: { payment: new mongoose.Types.ObjectId(payment.body.data._id), saleProposal: new mongoose.Types.ObjectId(proposalId), status: 'Active' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
    expect(activeSum[0].total).toBe(3000); // only the new amount counts, never 2000+3000

    const audit = await AuditLog.findOne({ entityType: 'PaymentAllocation', entityId: realloc.body.data._id, action: 'REALLOCATE' });
    expect(audit).toBeTruthy();
    expect(audit.remarks).toBe('corrected the split');
  });

  test('the original allocation needs no reason', async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 1000 });
    const payment = await recordPayment(invoiceRes.body.data._id, 1000);
    const res = await allocate({ payment: payment.body.data._id, saleProposal: invoiceRes.body.data.saleProposal, amount: 500 });
    expect(res.status).toBe(201);
    const audit = await AuditLog.findOne({ entityType: 'PaymentAllocation', entityId: res.body.data._id, action: 'CREATE' });
    expect(audit).toBeTruthy();
  });
});

describe('Duplicate and invalid allocation prevention', () => {
  test('the real database index rejects two Active allocations for the same (payment, saleProposal) pair, bypassing the controller entirely', async () => {
    const paymentId = new mongoose.Types.ObjectId();
    const proposalId = new mongoose.Types.ObjectId();
    const base = { invoice: new mongoose.Types.ObjectId(), payment: paymentId, saleProposal: proposalId, owner: new mongoose.Types.ObjectId(), amount: 100, status: 'Active', createdBy: new mongoose.Types.ObjectId() };
    await PaymentAllocation.create(base);
    await expect(PaymentAllocation.create(base)).rejects.toMatchObject({ code: 11000 });
  });

  test('a sale proposal not linked to the payment\'s invoice is rejected', async () => {
    const itemA = await makeItem(customerA);
    const itemOther = await makeItem(customerA);
    const invoice1 = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 1000 });
    const invoice2 = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemOther._id, buyer: buyerId, proposedPrice: 1000 });
    const payment1 = await recordPayment(invoice1.body.data._id, 1000);

    const res = await allocate({ payment: payment1.body.data._id, saleProposal: invoice2.body.data.saleProposal, amount: 500 });
    expect(res.status).toBe(409);
  });

  test('a Void payment cannot be allocated', async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 1000 });
    const payment = await recordPayment(invoiceRes.body.data._id, 1000);
    await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test void' });

    const res = await allocate({ payment: payment.body.data._id, saleProposal: invoiceRes.body.data.saleProposal, amount: 500 });
    expect(res.status).toBe(409);
  });
});

describe('Concurrency', () => {
  test('two concurrent allocation requests that together would exceed the payment amount: exactly one succeeds', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 6000 }, { item: itemB._id, proposedPrice: 6000 }],
    });
    const invoiceId = invoiceRes.body.data._id;
    const [proposalA, proposalB] = invoiceRes.body.data.saleProposals;
    const payment = await recordPayment(invoiceId, 5000);

    const [resA, resB] = await Promise.all([
      allocate({ payment: payment.body.data._id, saleProposal: proposalA, amount: 3000 }),
      allocate({ payment: payment.body.data._id, saleProposal: proposalB, amount: 3000 }),
    ]);
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 409]); // 3000+3000=6000 > 5000 received - only one can fit

    const total = await PaymentAllocation.aggregate([{ $match: { payment: new mongoose.Types.ObjectId(payment.body.data._id), status: 'Active' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
    expect(total[0].total).toBeLessThanOrEqual(5000);
  });
});

describe('Buyer Payment itself (pre-existing, unaffected by this phase)', () => {
  test('recording multiple payments against a Combined Invoice works exactly like a legacy single-owner invoice', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 5000 }, { item: itemB._id, proposedPrice: 5000 }],
    });
    const invoiceId = invoiceRes.body.data._id;

    const p1 = await recordPayment(invoiceId, 3000);
    expect(p1.status).toBe(201);
    const p2 = await recordPayment(invoiceId, 7000);
    expect(p2.status).toBe(201);

    const updatedInvoice = await request(app).get(`/api/invoices/${invoiceId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(updatedInvoice.body.data.amountPaid).toBe(10000);
    expect(updatedInvoice.body.data.paymentStatus).toBe('Paid');
  });

  test('legacy single-owner invoice payment recording is completely unaffected', async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 1000 });
    const payment = await recordPayment(invoiceRes.body.data._id, 1000);
    expect(payment.status).toBe(201);
    const invoice = await request(app).get(`/api/invoices/${invoiceRes.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(invoice.body.data.paymentStatus).toBe('Paid');
  });
});

describe('Permission enforcement', () => {
  test('a role without Admin/Accounts permission cannot create or view allocations', async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 1000 });
    const payment = await recordPayment(invoiceRes.body.data._id, 1000);

    const createRes = await allocate({ payment: payment.body.data._id, saleProposal: invoiceRes.body.data.saleProposal, amount: 500 }, salesMgrToken);
    expect(createRes.status).toBe(403);

    const listRes = await request(app).get('/api/payment-allocations').set('Authorization', `Bearer ${salesMgrToken}`);
    expect(listRes.status).toBe(403);
  });

  test('Accounts (Admin+Accounts gate) can create allocations', async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 1000 });
    const payment = await recordPayment(invoiceRes.body.data._id, 1000);
    const res = await allocate({ payment: payment.body.data._id, saleProposal: invoiceRes.body.data.saleProposal, amount: 500 }, accountsToken);
    expect(res.status).toBe(201);
  });
});
