const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const Item = require('../models/Item');
const Customer = require('../models/Customer');
const SalesInquiry = require('../models/SalesInquiry');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const stockMatchService = require('../services/stockMatchService');

let app;
let owner;
let adminToken;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');
  owner = await Customer.create({ customerId: 'CUST-INVD-1', name: 'INV-D Owner', phone: '9400000001', customerType: 'Individual Owner' });
  // Registered exactly once (per the first-admin-only /auth/register rule) -
  // every HTTP-level test below reuses this same token.
  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@invd.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

async function makeItem(overrides = {}) {
  const suffix = uniqueSuffix();
  return Item.create({
    itemId: `ITM-INVD-${suffix}`,
    name: 'LED Bulb 9W',
    category: 'Lighting',
    brand: 'Philips',
    length: 1,
    width: 1,
    height: 1,
    owner: owner._id,
    purchaseCost: 500,
    status: 'Available for Sale',
    ...overrides,
  });
}

async function makeInquiry(overrides = {}) {
  const suffix = uniqueSuffix();
  return SalesInquiry.create({
    inquiryNumber: `SI-INVD-${suffix}`,
    contactName: 'INV-D Contact',
    phone: `94${suffix}`.slice(0, 10),
    productName: 'LED Bulb 9W',
    category: 'Lighting',
    brand: 'Philips',
    length: 1,
    width: 1,
    height: 1,
    status: 'Waiting for Stock',
    ...overrides,
  });
}

describe('Phase INV-D: exact matching on Name + Category + Brand + Size', () => {
  test('all four criteria matching exactly is a confirmed, non-ambiguous Flexible match', async () => {
    const item = await makeItem();
    const inquiry = await makeInquiry();
    const result = stockMatchService.evaluatePair(inquiry, item);
    expect(result).toBeTruthy();
    expect(result.matchType).toBe('Flexible');
    expect(result.ambiguous).toBe(false);
  });

  test('case-insensitive Name, Category and Brand still produce a confirmed match', async () => {
    const item = await makeItem({ name: 'LED Bulb 9W', category: 'Lighting', brand: 'Philips' });
    const inquiry = await makeInquiry({ productName: 'led bulb 9w', category: 'LIGHTING', brand: 'PHILIPS' });
    const result = stockMatchService.evaluatePair(inquiry, item);
    expect(result.ambiguous).toBe(false);
  });

  test('leading/trailing whitespace and repeated internal spaces are normalized away', async () => {
    const item = await makeItem({ name: 'LED Bulb 9W' });
    const inquiry = await makeInquiry({ productName: '  LED   Bulb   9W  ' });
    const result = stockMatchService.evaluatePair(inquiry, item);
    expect(result.ambiguous).toBe(false);
  });

  test('exact dimension comparison in feet - identical dimensions confirm the Size criterion', async () => {
    const item = await makeItem({ length: 2.5, width: 1.25, height: 0.5 });
    const inquiry = await makeInquiry({ length: 2.5, width: 1.25, height: 0.5 });
    const result = stockMatchService.evaluatePair(inquiry, item);
    expect(result.ambiguous).toBe(false);
  });

  test('different dimensions on any one axis are an explicit conflict - never a match of any kind', async () => {
    const item = await makeItem({ length: 2, width: 1, height: 1 });
    const inquiry = await makeInquiry({ length: 3, width: 1, height: 1 });
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
  });

  test('missing dimensions on the inquiry never confirm an automatic match - ambiguous (manual review) instead', async () => {
    const item = await makeItem();
    const inquiry = await makeInquiry({ length: undefined, width: undefined, height: undefined });
    const result = stockMatchService.evaluatePair(inquiry, item);
    expect(result).toBeTruthy();
    expect(result.ambiguous).toBe(true);
    expect(result.reason).toMatch(/Size/);
  });

  test('missing dimensions on the item (never set) never confirm an automatic match either', async () => {
    const item = await makeItem({ length: undefined, width: undefined, height: undefined });
    const inquiry = await makeInquiry();
    const result = stockMatchService.evaluatePair(inquiry, item);
    expect(result.ambiguous).toBe(true);
  });

  test('a missing Brand on the inquiry is ambiguous, not confirmed, even with everything else matching', async () => {
    const item = await makeItem();
    const inquiry = await makeInquiry({ brand: undefined });
    const result = stockMatchService.evaluatePair(inquiry, item);
    expect(result.ambiguous).toBe(true);
    expect(result.reason).toMatch(/Brand/);
  });

  test('a missing Category on the inquiry is ambiguous, not confirmed', async () => {
    const item = await makeItem();
    const inquiry = await makeInquiry({ category: undefined });
    const result = stockMatchService.evaluatePair(inquiry, item);
    expect(result.ambiguous).toBe(true);
    expect(result.reason).toMatch(/Category/);
  });
});

describe('Phase INV-D: conflicts and the mandatory Name anchor', () => {
  test('a conflicting Brand (both sides present, different) excludes the item entirely - never ambiguous', async () => {
    const item = await makeItem({ brand: 'Philips' });
    const inquiry = await makeInquiry({ brand: 'Osram' });
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
  });

  test('a conflicting Category excludes the item entirely', async () => {
    const item = await makeItem({ category: 'Lighting' });
    const inquiry = await makeInquiry({ category: 'Furniture' });
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
  });

  test('a conflicting Name (both present, different) is never a match, even if brand/category/size all agree', async () => {
    const item = await makeItem({ name: 'LED Bulb 9W' });
    const inquiry = await makeInquiry({ productName: 'Ceiling Fan' });
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
  });

  test('brand+category+size all matching is never sufficient alone without Name - this is a stricter rule than before', async () => {
    const item = await makeItem({ name: 'LED Bulb 9W' });
    const inquiry = await makeInquiry({ productName: 'Something Else Entirely' });
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
  });
});

describe('Phase INV-D: legacy compatibility', () => {
  test('a legacy inquiry with only productName/productId (no brand/category/size ever set) is never a false confirmed match purely on SKU/productId equality', async () => {
    const item = await makeItem({ sku: 'SKU-LEGACY-1', name: 'Totally Different Name' });
    const inquiry = await makeInquiry({ productId: 'SKU-LEGACY-1', productName: 'Some Unrelated Product' });
    // The old Strict tier would have matched this purely on productId===sku;
    // the new engine never reads sku/itemId/productId for matching at all.
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
  });

  test('legacy SKU and Model fields are preserved on the Item, completely untouched by the new matching engine', async () => {
    const item = await makeItem({ sku: 'SKU-PRESERVED-1', model: 'Model-X' });
    const inquiry = await makeInquiry();
    stockMatchService.evaluatePair(inquiry, item); // exercise the matcher
    const reloaded = await Item.findById(item._id);
    expect(reloaded.sku).toBe('SKU-PRESERVED-1');
    expect(reloaded.model).toBe('Model-X');
  });

  test('a legacy inquiry record (created before this phase, no length/width/height fields at all) continues to load and be evaluated safely', async () => {
    const legacyInquiry = await SalesInquiry.create({
      inquiryNumber: `SI-LEGACY-${uniqueSuffix()}`,
      contactName: 'Legacy Contact',
      phone: '9400000099',
      productName: 'LED Bulb 9W',
      brand: 'Philips',
      category: 'Lighting',
      status: 'Waiting for Stock',
    });
    expect(legacyInquiry.length).toBeUndefined();
    const item = await makeItem();
    const result = stockMatchService.evaluatePair(legacyInquiry, item);
    expect(result.ambiguous).toBe(true); // missing size - never falsely confirmed
  });

  test('an unrelated legacy record sharing only a category is never incorrectly matched', async () => {
    const item = await makeItem({ name: 'Ceiling Fan', category: 'Lighting', brand: 'Havells' });
    const inquiry = await makeInquiry({ productName: 'LED Bulb 9W', category: 'Lighting', brand: 'Philips' });
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull(); // Name and Brand both conflict
  });
});

describe('Phase INV-D: alert workflow preservation (dedup, WhatsApp, quantity)', () => {
  test('a confirmed match still creates a StockAvailabilityAlert and promotes the inquiry to Newly Available', async () => {
    const item = await makeItem();
    const inquiry = await makeInquiry();
    const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'invd-event-1');
    expect(outcome.needsManualReview).toBe(false);
    const refreshed = await SalesInquiry.findById(inquiry._id);
    expect(refreshed.status).toBe('Newly Available');
    expect(refreshed.matchType).toBe('Flexible');
    const alert = await StockAvailabilityAlert.findById(outcome.alertId);
    expect(alert.whatsapp.status).toBe('DemoSent'); // demo mode preserved
  });

  test('an ambiguous match never promotes the inquiry and never attempts WhatsApp', async () => {
    const item = await makeItem();
    const inquiry = await makeInquiry({ brand: undefined });
    const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'invd-event-2');
    expect(outcome.needsManualReview).toBe(true);
    const refreshed = await SalesInquiry.findById(inquiry._id);
    expect(refreshed.status).toBe('Waiting for Stock');
    const alert = await StockAvailabilityAlert.findById(outcome.alertId);
    expect(alert.whatsapp.status).toBe('NotSent');
    expect(alert.whatsapp.attempts).toBe(0);
  });

  test('the same inquiry/item/stock-event combination never produces a second alert (dedup key preserved)', async () => {
    const item = await makeItem();
    const inquiry = await makeInquiry();
    const first = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'invd-dedupe-1');
    expect(first).toBeTruthy();
    const freshInquiry = await SalesInquiry.findById(inquiry._id);
    const second = await stockMatchService.evaluateAndRecordMatch(freshInquiry, item, 'invd-dedupe-1');
    expect(second).toBeNull();
    const alerts = await StockAvailabilityAlert.find({ inquiry: inquiry._id, item: item._id });
    expect(alerts.length).toBe(1);
  });

  test('a Batch item with zero available quantity never produces a confirmed (sufficient-quantity) match', async () => {
    const item = await makeItem({ trackingType: 'Batch', quantity: 0 });
    const inquiry = await makeInquiry({ quantity: 1 });
    const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'invd-zero-stock-1');
    expect(outcome.needsManualReview).toBe(true);
    expect(outcome.alertId).toBeTruthy(); // still logged for visibility, never a false auto-alert
  });

  test('an archived item is never matched even with every criterion agreeing', async () => {
    const item = await makeItem({ isArchived: true });
    const inquiry = await makeInquiry();
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
  });

  test('an item not Available for Sale is never matched', async () => {
    const item = await makeItem({ status: 'Sold' });
    const inquiry = await makeInquiry();
    expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
  });
});

describe('Phase INV-D: Serialized item regression', () => {
  test('a Serialized item (the default trackingType) matches and alerts exactly as a single unit, unaffected by the new criteria', async () => {
    const item = await makeItem(); // defaults to Serialized
    const inquiry = await makeInquiry();
    const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'invd-serialized-1');
    expect(outcome.needsManualReview).toBe(false);
    const alert = await StockAvailabilityAlert.findById(outcome.alertId);
    expect(alert.quantityAvailable).toBe(1);
  });
});

describe('Phase INV-D: role and permission restrictions', () => {
  test('a role outside salesInquiries.create (seeded to Admin + Sales/Buyer Manager only) cannot create an inquiry at all', async () => {
    const suffix = uniqueSuffix();
    await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: `accounts-invd-${suffix}@test.com`, password: 'AccountsPass123', role: 'Accounts' });
    const accountsToken = (await request(app).post('/api/auth/login').send({ email: `accounts-invd-${suffix}@test.com`, password: 'AccountsPass123' })).body.data.token;

    const res = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${accountsToken}`)
      .send({ contactName: 'Blocked Lead', phone: `94${suffix}`.slice(0, 10), productName: 'Blocked Product', length: 1 });
    expect(res.status).toBe(403);
  });

  test('length/width/height are accepted through the real create/update HTTP endpoints by an authorized role', async () => {
    const created = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'API Lead', phone: `94${uniqueSuffix()}`.slice(0, 10), productName: 'API Product', brand: 'Philips', category: 'Lighting', length: 2, width: 1, height: 0.5 });
    expect(created.status).toBe(201);
    expect(created.body.data.length).toBe(2);
    expect(created.body.data.width).toBe(1);
    expect(created.body.data.height).toBe(0.5);

    const updated = await request(app)
      .put(`/api/sales-inquiries/${created.body.data._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...created.body.data, length: 3 });
    expect(updated.status).toBe(200);
    expect(updated.body.data.length).toBe(3);
  });

  test('a negative length is rejected with 400', async () => {
    const res = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Lead', phone: `94${uniqueSuffix()}`.slice(0, 10), productName: 'Product', length: -1 });
    expect(res.status).toBe(400);
  });
});
