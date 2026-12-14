const request = require('supertest');
const Item = require('../models/Item');
// createPayment always wraps in a Mongo transaction, which a standalone
// mongod cannot run - needed here because one test records a Payment
// against the invoice before voiding it.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesToken;
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@invoicevoid.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@invoicevoid.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@invoicevoid.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@invoicevoid.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@invoicevoid.com', password: 'SalesPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'InvVoid Owner', phone: '9333300001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'InvVoid Buyer', phone: '9333300002' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function createRealInvoice(price) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `InvVoid Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
  const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  return { invoice: invoice.body.data, itemId: item.body.data._id, proposalId: proposal.body.data._id };
}

async function createQuotation() {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `InvVoid QItem ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const quotation = await request(app)
    .post('/api/invoices/quotation')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ item: item.body.data._id, buyer: buyerId, unitPrice: 5000 });
  return quotation.body.data;
}

test('Quotation can be cancelled with a reason, by Admin/Accounts/Sales Manager', async () => {
  const quotation = await createQuotation();
  const res = await request(app).post(`/api/invoices/${quotation._id}/cancel`).set('Authorization', `Bearer ${salesToken}`).send({ reason: 'buyer backed out' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Cancelled');
  expect(res.body.data.cancelReason).toBe('buyer backed out');
});

test('Cancel endpoint rejects a real Invoice', async () => {
  const { invoice } = await createRealInvoice(3000);
  const res = await request(app).post(`/api/invoices/${invoice._id}/cancel`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(res.status).toBe(400);
});

test('Void endpoint rejects a Quotation', async () => {
  const quotation = await createQuotation();
  const res = await request(app).post(`/api/invoices/${quotation._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(res.status).toBe(400);
});

test('Void without a reason is rejected (400)', async () => {
  const { invoice } = await createRealInvoice(2000);
  const res = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(400);
});

test('Sales/Buyer Manager cannot void a real Invoice (narrower than canManage)', async () => {
  const { invoice } = await createRealInvoice(2200);
  const res = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${salesToken}`).send({ reason: 'test' });
  expect(res.status).toBe(403);
});

test('Voiding a real Invoice with an active Payment against it is rejected until the payment is voided', async () => {
  const { invoice } = await createRealInvoice(1800);
  const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ invoice: invoice._id, direction: 'Receivable', amount: 1800 });

  const blocked = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'wrong invoice' });
  expect(blocked.status).toBe(409);

  await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'void the payment first' });

  const allowed = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'wrong invoice' });
  expect(allowed.status).toBe(200);
  expect(allowed.body.data.status).toBe('Void');
});

test('Voiding the same Invoice twice is rejected (409)', async () => {
  const { invoice } = await createRealInvoice(1500);
  const first = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dup test' });
  expect(first.status).toBe(200);
  const second = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dup test 2' });
  expect(second.status).toBe(409);
});

test('Voiding an Invoice returns warnings about Item/SaleProposal state it deliberately does not change', async () => {
  const { invoice, itemId, proposalId } = await createRealInvoice(2600);
  const res = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'needs manual follow-up' });
  expect(res.status).toBe(200);
  expect(Array.isArray(res.body.warnings)).toBe(true);
  expect(res.body.warnings.some((w) => w.includes('Item'))).toBe(true);
  expect(res.body.warnings.some((w) => w.includes('Sale Proposal'))).toBe(true);

  // Confirm the warned-about state really was left untouched, not silently fixed.
  const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(item.body.data.status).toBe('Sold');
  const proposal = await request(app).get(`/api/sale-proposals/${proposalId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(proposal.body.data.proposal.status).toBe('Converted');
});

// G. Invoice Details page's cancellation-details panel needs the reason,
// who, and when - GET /api/invoices/:id now populates voidedBy/cancelledBy
// with a name instead of a bare ObjectId.
test('GET /api/invoices/:id reports who voided an invoice, by name, with the reason and timestamp', async () => {
  const { invoice } = await createRealInvoice(1800);
  const voided = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'customer refused delivery' });
  expect(voided.status).toBe(200);

  const fetched = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(fetched.body.data.status).toBe('Void');
  expect(fetched.body.data.voidReason).toBe('customer refused delivery');
  expect(fetched.body.data.voidedBy.name).toBe('Admin');
  expect(fetched.body.data.voidedAt).toBeTruthy();
});

test('GET /api/invoices/:id reports who cancelled a Quotation, by name, with the reason and timestamp', async () => {
  const quotation = await createQuotation();
  const cancelled = await request(app).post(`/api/invoices/${quotation._id}/cancel`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'buyer backed out' });
  expect(cancelled.status).toBe(200);

  const fetched = await request(app).get(`/api/invoices/${quotation._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(fetched.body.data.status).toBe('Cancelled');
  expect(fetched.body.data.cancelReason).toBe('buyer backed out');
  expect(fetched.body.data.cancelledBy.name).toBe('Admin');
  expect(fetched.body.data.cancelledAt).toBeTruthy();
});

// ===================== Phase 12a.3 =====================

// A. Void Invoice followed by replacement.
test('a Void invoice no longer blocks creating a replacement invoice for the same proposal, and the original stays Void', async () => {
  const { invoice, proposalId } = await createRealInvoice(2700);
  const voided = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'wrong buyer snapshot' });
  expect(voided.status).toBe(200);

  const replacement = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(replacement.status).toBe(201);
  expect(replacement.body.data._id).not.toBe(invoice._id);
  expect(replacement.body.data.status).toBe('Active');

  const originalRefetched = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(originalRefetched.body.data.status).toBe('Void');
  expect(originalRefetched.body.data.voidReason).toBe('wrong buyer snapshot');
});

// B. Duplicate Active Invoice.
test('a second attempt to invoice an already-Active proposal does not create a duplicate, and the original is unchanged', async () => {
  const { invoice, proposalId } = await createRealInvoice(2900);
  const second = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(second.status).toBe(200);
  expect(second.body.data._id).toBe(invoice._id);

  const originalRefetched = await request(app).get(`/api/invoices/${invoice._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(originalRefetched.body.data.status).toBe('Active');
  expect(originalRefetched.body.data.grandTotal).toBe(invoice.grandTotal);
});

// C. Pending/Scheduled Dispatch.
test('voiding an invoice with a Pending Dispatch returns a Dispatch warning and leaves the Dispatch untouched', async () => {
  const { invoice, proposalId } = await createRealInvoice(3100);
  const dispatch = await request(app)
    .post('/api/dispatches')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ saleProposal: proposalId, deliveryAddress: '123 Test St', deliveryContactName: 'Test Contact', deliveryContactPhone: '9000000099' });
  expect(dispatch.status).toBe(201);
  expect(dispatch.body.data.status).toBe('Pending');

  const res = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'dispatch still pending' });
  expect(res.status).toBe(200);
  expect(res.body.warnings.some((w) => w.includes('Dispatch') && w.includes('Pending'))).toBe(true);

  const dispatchRefetched = await request(app).get(`/api/dispatches/${dispatch.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(dispatchRefetched.body.data.status).toBe('Pending');
});

// D. Dispatched/Delivered Dispatch and Expense.
test('voiding an invoice with a Dispatched Dispatch and its logged Expense warns about both and modifies neither', async () => {
  const { invoice, proposalId } = await createRealInvoice(3300);
  const dispatch = await request(app)
    .post('/api/dispatches')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ saleProposal: proposalId, deliveryAddress: '123 Test St', deliveryContactName: 'Test Contact', deliveryContactPhone: '9000000098', outboundLogisticsCost: 150 });
  const dispatched = await request(app)
    .post(`/api/dispatches/${dispatch.body.data._id}/dispatch`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ outboundLogisticsCost: 150, transporterName: 'Test Transporter' });
  expect(dispatched.status).toBe(200);
  expect(dispatched.body.data.status).toBe('Dispatched');

  const res = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'already dispatched, needs manual review' });
  expect(res.status).toBe(200);
  expect(res.body.warnings.some((w) => w.includes('Dispatch') && w.includes('Dispatched'))).toBe(true);
  expect(res.body.warnings.some((w) => w.includes('Expense') && w.includes('Outbound Logistics'))).toBe(true);

  const dispatchRefetched = await request(app).get(`/api/dispatches/${dispatch.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(dispatchRefetched.body.data.status).toBe('Dispatched');
  expect(dispatchRefetched.body.data.outboundLogisticsCost).toBe(150);
});

// E. Existing behavior, re-confirmed after the Task 1/2 changes.
test('mandatory reason, authorization, and Item/SaleProposal preservation still hold exactly as before', async () => {
  const { invoice, itemId, proposalId } = await createRealInvoice(3500);

  const noReason = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(noReason.status).toBe(400);

  const wrongRole = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${salesToken}`).send({ reason: 'test' });
  expect(wrongRole.status).toBe(403);

  const voided = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'final regression check' });
  expect(voided.status).toBe(200);

  const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(item.body.data.status).toBe('Sold');
  const proposal = await request(app).get(`/api/sale-proposals/${proposalId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(proposal.body.data.proposal.status).toBe('Converted');
});

// F. Invoice List: filtering by status (new - supports the Invoice List's
// Void/Cancelled filter dropdown).
test('the invoice list can be filtered by status (Active/Void), and a voided invoice is still returned by default', async () => {
  const { invoice } = await createRealInvoice(4200);
  const voided = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'filter test' });
  expect(voided.status).toBe(200);

  const all = await request(app).get('/api/invoices').set('Authorization', `Bearer ${adminToken}`);
  expect(all.body.data.some((i) => i._id === invoice._id && i.status === 'Void')).toBe(true);

  const onlyVoid = await request(app).get('/api/invoices').set('Authorization', `Bearer ${adminToken}`).query({ status: 'Void' });
  expect(onlyVoid.body.data.every((i) => i.status === 'Void')).toBe(true);
  expect(onlyVoid.body.data.some((i) => i._id === invoice._id)).toBe(true);

  const onlyActive = await request(app).get('/api/invoices').set('Authorization', `Bearer ${adminToken}`).query({ status: 'Active' });
  expect(onlyActive.body.data.some((i) => i._id === invoice._id)).toBe(false);
});
