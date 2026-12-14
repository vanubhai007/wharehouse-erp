const { startTestDb, stopTestDb } = require('./testUtils');
const Item = require('../models/Item');
const Customer = require('../models/Customer');
const SalesInquiry = require('../models/SalesInquiry');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const stockMatchService = require('../services/stockMatchService');

let owner;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  owner = await Customer.create({ customerId: 'CUST-PHB-1', name: 'Phase B Owner', phone: '9000000001', customerType: 'Individual Owner' });
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

// Phase INV-D: defaults now carry Name + Category + Brand + Size (Length x
// Width x Height), the new matching criteria - replacing the old
// itemId/sku/productId/model-based fixtures entirely. makeItem/makeInquiry
// default to the SAME values so a test that overrides nothing gets a
// confirmed match; individual tests override exactly the field(s) they
// need to break.
async function makeItem(overrides = {}) {
  const suffix = uniqueSuffix();
  return Item.create({
    itemId: `ITM-${suffix}`,
    name: 'Test Item',
    category: 'Mobile Phones',
    brand: 'Samsung',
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
    inquiryNumber: `SI-PHB-${suffix}`,
    contactName: 'Test Contact',
    phone: `90000${suffix}`.slice(0, 10),
    productName: 'Test Item',
    category: 'Mobile Phones',
    brand: 'Samsung',
    length: 1,
    width: 1,
    height: 1,
    status: 'Waiting for Stock',
    ...overrides,
  });
}

// 1. Exact match on all four approved criteria.
test('an exact Name + Category + Brand + Size match is a confirmed, non-ambiguous (Flexible) match', async () => {
  const item = await makeItem();
  const inquiry = await makeInquiry();
  const result = stockMatchService.evaluatePair(inquiry, item);
  expect(result).toBeTruthy();
  expect(result.matchType).toBe('Flexible');
  expect(result.ambiguous).toBe(false);
});

// 2. Case-insensitivity and whitespace normalization (Name/Category/Brand).
test('case-insensitive Name/Category/Brand and collapsed internal whitespace still confirm the match', async () => {
  const item = await makeItem({ name: 'LED  Desk   Lamp' });
  const inquiry = await makeInquiry({ productName: '  led desk lamp  ', category: 'MOBILE phones', brand: 'SAMSUNG' });
  const result = stockMatchService.evaluatePair(inquiry, item);
  expect(result.matchType).toBe('Flexible');
  expect(result.ambiguous).toBe(false);
});

// 3. Name is now the mandatory anchor - a Name conflict excludes the item
// entirely even when Category, Brand and Size all agree.
test('a Name conflict excludes the item entirely, even with Category, Brand and Size all matching', async () => {
  const item = await makeItem({ name: 'Test Item' });
  const inquiry = await makeInquiry({ productName: 'Completely Different Product' });
  expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
});

// Brand alone, or category alone, must never be sufficient - with Name
// matching but Brand (or Category) in explicit conflict, the item is
// excluded entirely (not ambiguous).
test('a Brand conflict (Name/Category otherwise matching) excludes the item entirely', async () => {
  const item = await makeItem({ brand: 'Samsung' });
  const inquiry = await makeInquiry({ brand: 'LG' });
  expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
});

test('a Category conflict (Name/Brand otherwise matching) excludes the item entirely', async () => {
  const item = await makeItem({ category: 'Mobile Phones' });
  const inquiry = await makeInquiry({ category: 'Televisions' });
  expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
});

// 4. Ambiguous match requiring manual review: Name matches, nothing
// conflicts, but Size cannot be confirmed (missing on the item).
test('a Name match with Size missing on the item is flagged ambiguous (manual review), never confirmed', async () => {
  const item = await makeItem({ length: undefined, width: undefined, height: undefined });
  const inquiry = await makeInquiry({ length: 2, width: 1, height: 1 });
  const result = stockMatchService.evaluatePair(inquiry, item);
  expect(result.matchType).toBe('Flexible');
  expect(result.ambiguous).toBe(true);
});

test('a Name match with Brand missing on the inquiry is flagged ambiguous (manual review), never confirmed', async () => {
  const item = await makeItem();
  const inquiry = await makeInquiry({ brand: undefined });
  const result = stockMatchService.evaluatePair(inquiry, item);
  expect(result.ambiguous).toBe(true);
});

// 5. Wrong dimensions rejection: an explicit Size conflict is never
// interchangeable just because Name/Brand/Category match.
test('an explicit Size conflict excludes the item entirely, even with matching Name, Brand and Category', async () => {
  const item = await makeItem({ length: 2, width: 1, height: 1 });
  const inquiry = await makeInquiry({ length: 3, width: 1, height: 1 });
  expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
});

test('matching dimensions on both sides (Name/Brand/Category also matching) is a Flexible, non-ambiguous match', async () => {
  const item = await makeItem({ length: 2.5, width: 1.25, height: 0.75 });
  const inquiry = await makeInquiry({ length: 2.5, width: 1.25, height: 0.75 });
  const result = stockMatchService.evaluatePair(inquiry, item);
  expect(result.matchType).toBe('Flexible');
  expect(result.ambiguous).toBe(false);
});

// 7. Archived Item rejection.
test('an archived item is never matched even if every other field matches', async () => {
  const item = await makeItem({ isArchived: true });
  const inquiry = await makeInquiry();
  expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
});

// 8. Unavailable Item rejection (any status other than Available for Sale).
test('an item that is not Available for Sale is never matched', async () => {
  const item = await makeItem({ status: 'Sold' });
  const inquiry = await makeInquiry();
  expect(stockMatchService.evaluatePair(inquiry, item)).toBeNull();
});

// 6. Insufficient quantity -> manual review, via the full record-and-save path.
test('insufficient quantity on a Batch item produces a manual-review alert, not an auto-alert', async () => {
  const item = await makeItem({ trackingType: 'Batch', quantity: 2 });
  const inquiry = await makeInquiry({ quantity: 5 });

  const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'event-insufficient-1');
  expect(outcome).toBeTruthy();
  expect(outcome.needsManualReview).toBe(true);

  const refreshed = await SalesInquiry.findById(inquiry._id);
  expect(refreshed.needsManualReview).toBe(true);
  expect(refreshed.status).toBe('Waiting for Stock'); // never auto-promoted to Newly Available

  const alert = await StockAvailabilityAlert.findById(outcome.alertId);
  expect(alert.needsManualReview).toBe(true);
  expect(alert.quantityAvailable).toBe(2);
  expect(alert.quantityRequested).toBe(5);
});

test('sufficient quantity produces an auto-alert and promotes the inquiry to Newly Available', async () => {
  const item = await makeItem({ trackingType: 'Batch', quantity: 10 });
  const inquiry = await makeInquiry({ quantity: 3 });

  const outcome = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'event-sufficient-1');
  expect(outcome.needsManualReview).toBe(false);

  const refreshed = await SalesInquiry.findById(inquiry._id);
  expect(refreshed.status).toBe('Newly Available');
  expect(refreshed.matchedItem.toString()).toBe(item._id.toString());
});

// 9. Duplicate alert prevention for the same inquiry/item/stock-event.
test('the same inquiry/item/stock-event combination never produces a second alert', async () => {
  const item = await makeItem();
  const inquiry = await makeInquiry();

  const first = await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'event-dedupe-1');
  expect(first).toBeTruthy();

  const freshInquiry = await SalesInquiry.findById(inquiry._id);
  const second = await stockMatchService.evaluateAndRecordMatch(freshInquiry, item, 'event-dedupe-1');
  expect(second).toBeNull();

  const alerts = await StockAvailabilityAlert.find({ inquiry: inquiry._id, item: item._id });
  expect(alerts.length).toBe(1);
});

// A new stock-event token (the item changed availability again later) is
// correctly treated as a distinct event, not a duplicate.
test('a different stock-event token for the same inquiry/item produces a second, distinct alert', async () => {
  const item = await makeItem();
  const inquiry = await makeInquiry();

  await stockMatchService.evaluateAndRecordMatch(inquiry, item, 'event-A');
  const freshInquiry = await SalesInquiry.findById(inquiry._id);
  const second = await stockMatchService.evaluateAndRecordMatch(freshInquiry, item, 'event-B');
  expect(second).toBeTruthy();

  const alerts = await StockAvailabilityAlert.find({ inquiry: inquiry._id, item: item._id });
  expect(alerts.length).toBe(2);
});

// recheckForItem: multiple waiting inquiries matching the same item each get
// their own alert, with no duplicates within a single recheck run.
test('recheckForItem matches every eligible waiting inquiry against one newly-available item, once each', async () => {
  const item = await makeItem({ name: 'Recheck Item', brand: 'Sony', category: 'Televisions' });
  const inquiryA = await makeInquiry({ productName: 'Recheck Item', brand: 'Sony', category: 'Televisions' });
  const inquiryB = await makeInquiry({ productName: 'Recheck Item', brand: 'Sony', category: 'Televisions' });
  const unrelated = await makeInquiry({ productName: 'Something Else Entirely' });

  const results = await stockMatchService.recheckForItem(item._id);
  const matchedIds = results.filter((r) => !r.error).map((r) => String(r.inquiryId));
  expect(matchedIds).toContain(String(inquiryA._id));
  expect(matchedIds).toContain(String(inquiryB._id));
  expect(matchedIds).not.toContain(String(unrelated._id));

  const alertsForItem = await StockAvailabilityAlert.find({ item: item._id });
  expect(alertsForItem.length).toBe(2); // exactly one per matched inquiry, no duplicates
});

test('recheckForItem returns nothing for an archived or unavailable item', async () => {
  const soldItem = await makeItem({ status: 'Sold' });
  await makeInquiry();
  const results = await stockMatchService.recheckForItem(soldItem._id);
  expect(results.length).toBe(0);
});
