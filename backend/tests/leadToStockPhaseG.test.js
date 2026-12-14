const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const { FOLLOW_UP_OUTCOMES } = require('../config/constants');

let app;
let adminToken;
let customerId;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phaseg.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  const customerRes = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase G Owner', phone: '9900000001' });
  customerId = customerRes.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

async function createInquiry() {
  const suffix = uniqueSuffix();
  const res = await request(app)
    .post('/api/sales-inquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ contactName: 'Phase G Lead', phone: `99${suffix}`.slice(0, 10), productName: 'Phase G Product' });
  return res.body.data._id;
}

// Gap fill: every valid FOLLOW_UP_OUTCOMES value is individually accepted.
describe.each(FOLLOW_UP_OUTCOMES)('follow-up outcome "%s"', (value) => {
  test('is accepted by the office follow-up-outcome endpoint', async () => {
    const id = await createInquiry();
    const res = await request(app)
      .post(`/api/sales-inquiries/${id}/follow-up-outcome`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ outcome: value });
    expect(res.status).toBe(200);
    expect(res.body.data.followUpOutcome).toBe(value);
  });
});

// Gap fill: the Dashboard's convertedToSale count genuinely reflects
// followUpOutcome, end to end through the real HTTP endpoints - not just
// asserted at the aggregation level.
test('the Dashboard convertedToSale count increases exactly when a lead is marked Converted to Sale', async () => {
  const before = (await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`)).body.data.stockAvailabilityLeads.counts.convertedToSale;

  const id = await createInquiry();
  await request(app).post(`/api/sales-inquiries/${id}/follow-up-outcome`).set('Authorization', `Bearer ${adminToken}`).send({ outcome: 'Interested' });

  const afterInterested = (await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`)).body.data.stockAvailabilityLeads.counts.convertedToSale;
  expect(afterInterested).toBe(before); // not yet converted

  await request(app).post(`/api/sales-inquiries/${id}/follow-up-outcome`).set('Authorization', `Bearer ${adminToken}`).send({ outcome: 'Converted to Sale' });

  const afterConverted = (await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`)).body.data.stockAvailabilityLeads.counts.convertedToSale;
  expect(afterConverted).toBe(before + 1);
});

// Full end-to-end happy path across every phase in one real HTTP flow:
// inquiry waits -> matching item is created (Phase C trigger) -> Phase
// INV-D's Name+Category+Brand+Size match found (Phase B) -> WhatsApp
// demo-sent (Phase F) -> Dashboard counts update (Phase D) -> office
// records the final outcome (Phase E) -> Dashboard reflects it.
test('full lifecycle: waiting inquiry -> stock arrives -> matched -> demo WhatsApp alert -> dashboard updates -> outcome recorded', async () => {
  const suffix = uniqueSuffix();
  const itemName = `End To End Item ${suffix}`;

  const inquiryRes = await request(app)
    .post('/api/sales-inquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ contactName: 'End To End Lead', phone: `99${suffix}`.slice(0, 10), productName: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1 });
  const inquiryId = inquiryRes.body.data._id;
  await request(app).post(`/api/sales-inquiries/${inquiryId}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Waiting for Stock' });

  const beforeCounts = (await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`)).body.data.stockAvailabilityLeads.counts;

  // Stock arrives: a freshly created item now starts 'Available for Sale'
  // immediately (the model's default - see Item.js), so creation itself is
  // the Lead-to-Stock trigger point - it produces the identical observable
  // match/alert outcome this test actually asserts on.
  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 800 });
  expect(itemRes.status).toBe(201);
  expect(itemRes.body.data.status).toBe('Available for Sale');

  // Matched and promoted to Newly Available.
  const inquiryAfterMatch = await request(app).get(`/api/sales-inquiries/${inquiryId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(inquiryAfterMatch.body.data.status).toBe('Newly Available');
  expect(inquiryAfterMatch.body.data.matchType).toBe('Flexible');

  // WhatsApp alert demo-sent, visible via the delivery-log endpoint.
  const alertsRes = await request(app).get(`/api/sales-inquiries/${inquiryId}/alerts`).set('Authorization', `Bearer ${adminToken}`);
  expect(alertsRes.body.data.length).toBe(1);
  expect(alertsRes.body.data[0].whatsapp.status).toBe('DemoSent');

  // Dashboard counts moved from waitingForStock to newlyAvailable/callPending.
  const afterCounts = (await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`)).body.data.stockAvailabilityLeads.counts;
  expect(afterCounts.newlyAvailable).toBe(beforeCounts.newlyAvailable + 1);
  expect(afterCounts.callPending).toBe(beforeCounts.callPending + 1);

  // Office records the final outcome.
  const outcomeRes = await request(app)
    .post(`/api/sales-inquiries/${inquiryId}/follow-up-outcome`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ outcome: 'Converted to Sale', notes: 'Customer purchased in store' });
  expect(outcomeRes.status).toBe(200);

  // callPending drops back out (outcome now recorded), convertedToSale rises.
  const finalCounts = (await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`)).body.data.stockAvailabilityLeads.counts;
  expect(finalCounts.callPending).toBe(afterCounts.callPending - 1);
  expect(finalCounts.convertedToSale).toBe(beforeCounts.convertedToSale + 1);
});
