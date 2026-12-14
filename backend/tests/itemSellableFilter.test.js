// Bug fix: the New Sale Proposal item dropdown used to list a Batch item
// purely by `status === 'Available for Sale'`, which stays true forever
// for a Batch item even after FIFO allocation has reserved all of its
// remaining stock (Phase INV-C's itemStatusIsProposalDriven design never
// flips a Batch item's status - see itemController.js's buildItemFilter
// comment on the new `sellable=true` option). A Serialized item already
// worked correctly (its own status leaves 'Available for Sale' the
// moment it is proposed), so these tests cover both tracking types.
const request = require('supertest');
const Item = require('../models/Item');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@sellable.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sellable Owner', phone: '9600000001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sellable Buyer', phone: '9600000002' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeAvailableItem(overrides = {}) {
  // Items now default to 'Available for Sale' immediately on creation - no
  // status walk needed.
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `Sellable ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 500, ...overrides,
  });
  return res.body.data._id;
}

function sellableList() {
  return request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ sellable: 'true', limit: 200 });
}

test('a Serialized item that is Available for Sale appears in the sellable list', async () => {
  const itemId = await makeAvailableItem();
  const res = await sellableList();
  expect(res.status).toBe(200);
  expect(res.body.data.some((i) => i._id === itemId)).toBe(true);
});

test('a Serialized item that is not currently Available for Sale is excluded (unchanged, pre-existing behavior)', async () => {
  const created = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: `Not Yet ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 500 });
  // Items now default to 'Available for Sale' immediately, so to exercise
  // the "not currently available" exclusion, move it away one step via the
  // Admin correction path (utils/statusTransition.js).
  await request(app).post(`/api/items/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Under Refurbishment' });
  const res = await sellableList();
  expect(res.body.data.some((i) => i._id === created.body.data._id)).toBe(false);
});

test('a Serialized item already proposed (status moved on) is excluded, same as before this fix', async () => {
  const itemId = await makeAvailableItem();
  await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
  const res = await sellableList();
  expect(res.body.data.some((i) => i._id === itemId)).toBe(false);
});

test('a Batch item with available quantity > 0 appears in the sellable list, with its quantity intact', async () => {
  const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 5, length: 1, width: 1, height: 1, condition: 'Good' });
  const res = await sellableList();
  const found = res.body.data.find((i) => i._id === itemId);
  expect(found).toBeTruthy();
  expect(found.quantity).toBe(5);
});

test('a Batch item partially reserved (quantity still > 0) still appears in the sellable list', async () => {
  const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 5, length: 1, width: 1, height: 1, condition: 'Good' });
  await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 2 });
  const res = await sellableList();
  const found = res.body.data.find((i) => i._id === itemId);
  expect(found).toBeTruthy();
  expect(found.quantity).toBe(3);
});

// This is the exact bug: before the fix, this item (status stuck at
// 'Available for Sale' forever, quantity 0) stayed listed indefinitely.
test('BUG FIX: a Batch item fully reserved (quantity === 0) is excluded from the sellable list, even though its status is still Available for Sale', async () => {
  const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 3, length: 2, width: 2, height: 2, condition: 'Good' });
  await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 3 });

  const stillAvailableBySatusAlone = await Item.findById(itemId);
  expect(stillAvailableBySatusAlone.status).toBe('Available for Sale'); // confirms the underlying design gap this fix works around
  expect(stillAvailableBySatusAlone.quantity).toBe(0);

  const res = await sellableList();
  expect(res.body.data.some((i) => i._id === itemId)).toBe(false);

  // The plain, pre-existing status filter (used by inventory lists/
  // reports/dashboard, unrelated to this fix) is deliberately left
  // unaffected - it still returns this item, since nothing else in the
  // app was asked to change.
  const plain = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ status: 'Available for Sale', limit: 200 });
  expect(plain.body.data.some((i) => i._id === itemId)).toBe(true);
});

test('an archived item is never sellable, Batch or Serialized', async () => {
  const serializedId = await makeAvailableItem();
  await request(app).post(`/api/items/${serializedId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  const batchId = await makeAvailableItem({ trackingType: 'Batch', quantity: 2, length: 1, width: 1, height: 1, condition: 'Good' });
  await request(app).post(`/api/items/${batchId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });

  const res = await sellableList();
  expect(res.body.data.some((i) => i._id === serializedId)).toBe(false);
  expect(res.body.data.some((i) => i._id === batchId)).toBe(false);
});

test('owner restriction still works together with sellable=true', async () => {
  const otherOwner = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Other Sellable Owner', phone: '9600000003' })).body.data._id;
  const itemId = await makeAvailableItem({ owner: otherOwner });
  const res = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ sellable: 'true', owner: otherOwner, limit: 200 });
  expect(res.body.data.every((i) => i._id === itemId || i.owner?._id === otherOwner || i.owner === otherOwner)).toBe(true);
  expect(res.body.data.some((i) => i._id === itemId)).toBe(true);
});

test('the plain status filter (no sellable param) remains completely unchanged for every other existing caller', async () => {
  const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 2, length: 3, width: 3, height: 3, condition: 'Good' });
  await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 2 });
  const plain = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ status: 'Available for Sale', limit: 200 });
  expect(plain.body.data.some((i) => i._id === itemId)).toBe(true); // unaffected, exactly as before this fix
});
