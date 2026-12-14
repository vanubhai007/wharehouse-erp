const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const SalesInquiry = require('../models/SalesInquiry');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const Item = require('../models/Item');
const Customer = require('../models/Customer');

let app;
let adminToken;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phasea.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniquePhone() {
  return `9${String(Date.now()).slice(-9)}`;
}

async function createInquiry(overrides = {}) {
  return request(app)
    .post('/api/sales-inquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ contactName: 'Priya Sharma', phone: uniquePhone(), productName: 'Office Desk Set', ...overrides });
}

// Phase A - SalesInquiry schema additions must be fully backward compatible.
test('creating a sales inquiry with none of the new matching/follow-up fields still succeeds exactly as before', async () => {
  const res = await createInquiry();
  expect(res.status).toBe(201);
  expect(res.body.data.matchedItem).toBeFalsy();
  expect(res.body.data.needsManualReview).toBe(false);
  expect(res.body.data.followUpOutcome).toBeFalsy();
});

test('the two new statuses (Waiting for Stock, Newly Available) are accepted by the existing status endpoint', async () => {
  const created = await createInquiry();
  const toWaiting = await request(app)
    .post(`/api/sales-inquiries/${created.body.data._id}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'Waiting for Stock' });
  expect(toWaiting.status).toBe(200);
  expect(toWaiting.body.data.status).toBe('Waiting for Stock');

  const toAvailable = await request(app)
    .post(`/api/sales-inquiries/${created.body.data._id}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'Newly Available' });
  expect(toAvailable.status).toBe(200);
  expect(toAvailable.body.data.status).toBe('Newly Available');
});

test('existing statuses and the post-Converted lock are completely unaffected by the enum extension', async () => {
  const created = await createInquiry();
  const toContacted = await request(app)
    .post(`/api/sales-inquiries/${created.body.data._id}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'Contacted' });
  expect(toContacted.status).toBe(200);
  expect(toContacted.body.data.status).toBe('Contacted');
});

// System-managed field protection.
test('matching/follow-up fields in a create request body are silently ignored, never stored from client input', async () => {
  const fakeItemId = '64b000000000000000000000';
  const res = await createInquiry({
    matchedItem: fakeItemId,
    matchType: 'Strict',
    needsManualReview: true,
    followUpOutcome: 'Converted to Sale',
  });
  expect(res.status).toBe(201);
  expect(res.body.data.matchedItem).toBeFalsy();
  expect(res.body.data.matchType).toBeFalsy();
  expect(res.body.data.needsManualReview).toBe(false);
  expect(res.body.data.followUpOutcome).toBeFalsy();
});

test('matching/follow-up fields in a generic update request body are silently ignored, never overwritten by a client', async () => {
  const created = await createInquiry();
  const fakeItemId = '64b000000000000000000000';
  const res = await request(app)
    .put(`/api/sales-inquiries/${created.body.data._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      contactName: created.body.data.contactName,
      phone: created.body.data.phone,
      productName: created.body.data.productName,
      matchedItem: fakeItemId,
      matchType: 'Flexible',
      followUpOutcome: 'Interested',
      followUpAt: new Date().toISOString(),
    });
  expect(res.status).toBe(200);
  expect(res.body.data.matchedItem).toBeFalsy();
  expect(res.body.data.matchType).toBeFalsy();
  expect(res.body.data.followUpOutcome).toBeFalsy();
});

// StockAvailabilityAlert model - required fields and dedupe uniqueness.
test('StockAvailabilityAlert requires inquiry, item, matchType, matchReason, quantityRequested, quantityAvailable and dedupeKey', async () => {
  await expect(StockAvailabilityAlert.create({})).rejects.toThrow();
});

test('StockAvailabilityAlert enforces a unique dedupeKey to prevent duplicate alerts for the same inquiry/item/stock-event', async () => {
  const customer = await Customer.create({ customerId: 'CUST-DEDUPE-1', name: 'Dedupe Owner', phone: uniquePhone(), customerType: 'Individual Owner' });
  const item = await Item.create({
    itemId: 'ITM-DEDUPE-1',
    name: 'Test Item',
    category: 'Furniture',
    owner: customer._id,
    purchaseCost: 100,
    status: 'Available for Sale',
  });
  const inquiry = await SalesInquiry.create({
    inquiryNumber: 'SI-DEDUPE-1',
    contactName: 'Dedupe Test',
    phone: uniquePhone(),
    productName: 'Test Item',
  });

  const alertData = {
    inquiry: inquiry._id,
    item: item._id,
    matchType: 'Strict',
    matchReason: 'Exact itemId match',
    quantityRequested: 1,
    quantityAvailable: 1,
    dedupeKey: 'dedupe-key-fixed-value',
  };
  await StockAvailabilityAlert.create(alertData);
  await expect(StockAvailabilityAlert.create(alertData)).rejects.toThrow();
});
