const { startTestDb, stopTestDb } = require('./testUtils');
const Item = require('../models/Item');
const Customer = require('../models/Customer');
const SalesInquiry = require('../models/SalesInquiry');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const stockMatchService = require('../services/stockMatchService');
const notificationService = require('../services/notificationService');

let owner;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  owner = await Customer.create({ customerId: 'CUST-PHF-1', name: 'Phase F Owner', phone: '9800000001', customerType: 'Individual Owner' });
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

// Phase INV-D: defaults now carry Name + Category + Brand + Size, the new
// matching criteria - replacing the old sku/productId-based fixtures. Both
// helpers default to the SAME values so a test that overrides nothing gets
// a confirmed match.
async function makeItem(overrides = {}) {
  const suffix = uniqueSuffix();
  return Item.create({
    itemId: `ITM-PHF-${suffix}`,
    name: 'Phase F Item',
    category: 'Electronics',
    brand: 'Generic',
    length: 1,
    width: 1,
    height: 1,
    owner: owner._id,
    purchaseCost: 1000,
    status: 'Available for Sale',
    ...overrides,
  });
}

async function makeInquiry(overrides = {}) {
  const suffix = uniqueSuffix();
  return SalesInquiry.create({
    inquiryNumber: `SI-PHF-${suffix}`,
    contactName: 'Phase F Contact',
    phone: `98${suffix}`.slice(0, 10),
    productName: 'Phase F Item',
    category: 'Electronics',
    brand: 'Generic',
    length: 1,
    width: 1,
    height: 1,
    status: 'Waiting for Stock',
    ...overrides,
  });
}

test('notificationService is running in demo mode in this test environment (no real credentials configured)', () => {
  expect(notificationService.whatsappConfigured).toBe(false);
});

// Demo Mode.
test('a confirmed match sends a demo-mode WhatsApp alert, tracked on the alert document only', async () => {
  const item = await makeItem();
  const inquiry = await makeInquiry();

  const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'demo-event-1');
  expect(outcome.needsManualReview).toBe(false);

  const alert = await StockAvailabilityAlert.findById(outcome.alertId);
  expect(alert.whatsapp.status).toBe('DemoSent');
  expect(alert.whatsapp.attempts).toBe(1);
  expect(alert.whatsapp.sentAt).toBeTruthy();
  expect(alert.whatsapp.lastError).toBeFalsy();

  // Dashboard-side fields are unaffected by (and independent of) the WhatsApp outcome.
  const refreshedInquiry = await SalesInquiry.findById(inquiry._id);
  expect(refreshedInquiry.status).toBe('Newly Available');
});

// Manual-review matches never attempt WhatsApp at all.
test('an ambiguous (manual-review) match never attempts a WhatsApp send', async () => {
  // Name/Category/Brand all match, but Size is missing on the item - never
  // conflicting, just unconfirmable, which is exactly what makes this
  // ambiguous rather than confirmed or excluded.
  const item = await makeItem({ length: undefined, width: undefined, height: undefined });
  const inquiry = await makeInquiry();

  const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'manual-review-event-1');
  expect(outcome.needsManualReview).toBe(true);

  const alert = await StockAvailabilityAlert.findById(outcome.alertId);
  expect(alert.whatsapp.status).toBe('NotSent');
  expect(alert.whatsapp.attempts).toBe(0);
});

// Simulated provider failure - must not corrupt the inquiry or alert.
test('a simulated WhatsApp provider failure is recorded as Failed and never breaks the match or inquiry update', async () => {
  const item = await makeItem();
  const inquiry = await makeInquiry();

  const spy = jest.spyOn(notificationService.events, 'stockAvailable').mockRejectedValue(new Error('simulated provider outage'));

  const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'fail-event-1');
  expect(outcome).toBeTruthy(); // the match itself still succeeded
  expect(outcome.needsManualReview).toBe(false);

  const alert = await StockAvailabilityAlert.findById(outcome.alertId);
  expect(alert.whatsapp.status).toBe('Failed');
  expect(alert.whatsapp.attempts).toBe(1);
  expect(alert.whatsapp.lastError).toBe('simulated provider outage');
  // Never a raw provider object or credential - just the plain message.
  expect(alert.whatsapp.lastError).not.toMatch(/Authorization|Bearer|token/i);

  const refreshedInquiry = await SalesInquiry.findById(inquiry._id);
  expect(refreshedInquiry.status).toBe('Newly Available'); // dashboard side unaffected by the WhatsApp failure

  spy.mockRestore();
});

// Duplicate prevention: no real messages sent twice for the same event.
test('the same inquiry/item/stock-event combination never attempts a second WhatsApp send', async () => {
  const item = await makeItem();
  const inquiry = await makeInquiry();

  const first = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'no-dup-event-1');
  const freshInquiry = await SalesInquiry.findById(inquiry._id);
  const second = await stockMatchService.evaluateAndRecordMatch(freshInquiry, item, 'no-dup-event-1');
  expect(second).toBeNull();

  const alerts = await StockAvailabilityAlert.find({ inquiry: inquiry._id, item: item._id });
  expect(alerts.length).toBe(1);
  expect(alerts[0].whatsapp.attempts).toBe(1);
});

// Retry handling - safe, idempotent, never a duplicate alert record.
test('retryWhatsAppAlert only re-attempts a currently Failed alert, on the same document', async () => {
  const item = await makeItem();
  const inquiry = await makeInquiry();

  const spy = jest.spyOn(notificationService.events, 'stockAvailable').mockRejectedValueOnce(new Error('transient failure'));
  const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'retry-event-1');
  let alert = await StockAvailabilityAlert.findById(outcome.alertId);
  expect(alert.whatsapp.status).toBe('Failed');
  spy.mockRestore();

  const retried = await stockMatchService.retryWhatsAppAlert(outcome.alertId);
  expect(retried.whatsapp.status).toBe('DemoSent'); // real call this time (demo mode), succeeds
  expect(retried.whatsapp.attempts).toBe(2);

  // Retrying again (already DemoSent, not Failed) is a safe no-op - no new attempt.
  const second = await stockMatchService.retryWhatsAppAlert(outcome.alertId);
  expect(second.whatsapp.attempts).toBe(2);

  const alertsForInquiry = await StockAvailabilityAlert.find({ inquiry: inquiry._id });
  expect(alertsForInquiry.length).toBe(1); // never duplicated
});

// Delivery status reporting via the office-facing API.
test('GET /sales-inquiries/:id/alerts and the retry endpoint report delivery status correctly', async () => {
  const request = require('supertest');
  const app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phasef.com', password: 'AdminPass123', role: 'Admin' });
  const adminToken = admin.body.data.token;

  const customerRes = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase F API Owner', phone: '9800000099' });
  const itemName = `API Item ${uniqueSuffix()}`;
  const apiItem = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerRes.body.data._id, purchaseCost: 500,
  });
  await Item.updateOne({ _id: apiItem.body.data._id }, { status: 'Available for Sale' });

  const inquiryRes = await request(app)
    .post('/api/sales-inquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ contactName: 'API Lead', phone: '9800000098', productName: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1 });
  await request(app).post(`/api/sales-inquiries/${inquiryRes.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Waiting for Stock' });

  // Re-trigger matching manually since this item already existed before the inquiry was created.
  await stockMatchService.triggerStockRecheck((await Item.findOne({ name: itemName }))._id);

  const alertsRes = await request(app).get(`/api/sales-inquiries/${inquiryRes.body.data._id}/alerts`).set('Authorization', `Bearer ${adminToken}`);
  expect(alertsRes.status).toBe(200);
  expect(alertsRes.body.data.length).toBe(1);
  expect(alertsRes.body.data[0].whatsapp.status).toBe('DemoSent');
  expect(alertsRes.body.data[0].item.name).toBe(itemName); // sku is no longer the matching key - Name is

  // Retrying a DemoSent alert via the API is a safe no-op, not an error.
  const retryRes = await request(app)
    .post(`/api/sales-inquiries/${inquiryRes.body.data._id}/alerts/${alertsRes.body.data[0]._id}/retry-whatsapp`)
    .set('Authorization', `Bearer ${adminToken}`);
  expect(retryRes.status).toBe(200);
  expect(retryRes.body.data.whatsapp.attempts).toBe(1); // unchanged - not re-sent
});
