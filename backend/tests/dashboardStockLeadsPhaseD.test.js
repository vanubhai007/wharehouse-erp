const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const Item = require('../models/Item');
const Customer = require('../models/Customer');

let app;
let adminToken;
let staffToken;
let customerId;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phased.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = (await request(app).post('/api/auth/login').send({ email: 'admin@phased.com', password: 'AdminPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@phased.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@phased.com', password: 'StaffPass123' })).body.data.token;

  const customerRes = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase D Owner', phone: '9600000001' });
  customerId = customerRes.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

// Phase INV-D: matching is now Name+Category+Brand+Size, not sku/productId
// equality - `itemName` lets the caller pick the exact name the eventual
// matching item (if any) must also use. Defaults to its own unique,
// never-matched name for the "stays waiting" case.
async function createWaitingInquiry(itemName) {
  const suffix = uniqueSuffix();
  const name = itemName || `Generic Product ${suffix}`;
  const res = await request(app)
    .post('/api/sales-inquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ contactName: 'Phase D Lead', phone: `9${suffix}`.slice(0, 10), productName: name, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1 });
  await request(app).post(`/api/sales-inquiries/${res.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Waiting for Stock' });
  return { id: res.body.data._id, name };
}

// Final Change Phase, Change 1: these 4 cards previously linked to
// '/reports/expenses' and '/reports/cost-sheet' directly, paths the React
// Router never registers (only '/reports' itself is a route - ReportsHub
// reads tab/category from the query string instead). Locks in the fix.
test('the cost/expense dashboard cards link to the real /reports route with a tab (and category, where applicable)', async () => {
  const res = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(200);
  const { cards } = res.body.data;
  expect(cards.refurbishmentExpense.link).toBe('/reports?tab=expenses&category=Refurbishment');
  expect(cards.marketingExpense.link).toBe('/reports?tab=expenses&category=Marketing');
  expect(cards.logisticsExpense.link).toBe('/reports?tab=expenses');
  expect(cards.totalInventoryCost.link).toBe('/reports?tab=cost-sheet');
  for (const key of ['refurbishmentExpense', 'marketingExpense', 'logisticsExpense', 'totalInventoryCost']) {
    expect(cards[key].link).not.toMatch(/^\/reports\/(expenses|cost-sheet)/); // never the broken path-segment form
  }
});

test('the dashboard reports accurate, non-overlapping stock availability lead counts', async () => {
  const before = (await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`)).body.data.stockAvailabilityLeads.counts;

  const waiting = await createWaitingInquiry();

  const matchedItemName = `Matched Item ${uniqueSuffix()}`;
  const matched = await createWaitingInquiry(matchedItemName);
  const matchedItem = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: matchedItemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 500 });
  expect(matchedItem.body.data.status).toBe('Available for Sale'); // triggers the match immediately on creation

  const res = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
  const after = res.body.data.stockAvailabilityLeads.counts;

  expect(after.waitingForStock).toBe(before.waitingForStock + 1); // only the unmatched one
  expect(after.newlyAvailable).toBe(before.newlyAvailable + 1); // the matched one
  expect(after.callPending).toBe(before.callPending + 1); // matched, no follow-up outcome yet
});

test('the embedded leads list populates the matched item and is capped to the most recent 10', async () => {
  const itemName = `Populate Check Item ${uniqueSuffix()}`;
  const { id } = await createWaitingInquiry(itemName);
  const populateItem = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 500 });
  expect(populateItem.body.data.status).toBe('Available for Sale'); // triggers the match immediately on creation

  const res = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
  const lead = res.body.data.stockAvailabilityLeads.leads.find((l) => l._id === id);
  expect(lead).toBeTruthy();
  expect(lead.matchedItem).toBeTruthy();
  expect(lead.matchedItem.name).toBe(itemName); // sku is no longer the matching key - Name is
  expect(lead.status).toBe('Newly Available');
  expect(res.body.data.stockAvailabilityLeads.leads.length).toBeLessThanOrEqual(10);
});

test('the sales inquiries list endpoint accepts a comma-separated status filter (new capability, backward compatible)', async () => {
  const a = await createWaitingInquiry();
  const b = await createWaitingInquiry();
  await request(app).post(`/api/sales-inquiries/${b.id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Lost' });

  const combined = await request(app)
    .get('/api/sales-inquiries')
    .query({ status: 'Waiting for Stock,Lost', limit: 100 })
    .set('Authorization', `Bearer ${adminToken}`);
  expect(combined.status).toBe(200);
  const ids = combined.body.data.map((i) => i._id);
  expect(ids).toContain(a.id);
  expect(ids).toContain(b.id);

  // Single-value usage is completely unaffected.
  const single = await request(app)
    .get('/api/sales-inquiries')
    .query({ status: 'Lost', limit: 100 })
    .set('Authorization', `Bearer ${adminToken}`);
  expect(single.status).toBe(200);
  expect(single.body.data.every((i) => i.status === 'Lost')).toBe(true);
});
