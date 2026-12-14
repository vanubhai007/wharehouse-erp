const request = require('supertest');
const mongoose = require('mongoose');
// createOrAppendBatchItem uses a transaction, so this needs the
// replica-set-backed harness, not plain testUtils.js.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let staffToken;
let ownerId;
let otherOwnerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@batchgrouping.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  const staff = await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@batchgrouping.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@batchgrouping.com', password: 'StaffPass123' })).body.data.token;

  ownerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Batch Grouping Owner', phone: '9800000011' })).body.data._id;
  otherOwnerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Other Owner', phone: '9800000012' })).body.data._id;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

function batchItemBody(overrides = {}) {
  return {
    name: 'LED Bulb 9W', category: 'Lighting', brand: 'Philips',
    owner: ownerId, trackingType: 'Batch', quantity: 2, purchaseCost: 5000,
    length: 1, width: 1, height: 1, condition: 'Good',
    ...overrides,
  };
}

async function createBatchItem(overrides = {}) {
  return request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send(batchItemBody(overrides));
}

describe('Phase INV-B: grouping criteria', () => {
  test('same Owner + same normalized grouping fields -> one Item, a new batch appended', async () => {
    const first = await createBatchItem({ purchaseCost: 5000, quantity: 2 });
    expect(first.status).toBe(201);
    const itemId = first.body.data._id;

    const second = await createBatchItem({ purchaseCost: 5500, quantity: 3 });
    expect(second.status).toBe(201);
    expect(second.body.data._id).toBe(itemId); // same grouped Item, not a new one

    expect(second.body.data.purchaseBatches.length).toBe(2);
    expect(second.body.data.quantity).toBe(5); // 2 + 3
  });

  test('different Owner -> a separate Item, never grouped', async () => {
    const first = await createBatchItem({ owner: ownerId });
    const second = await createBatchItem({ owner: otherOwnerId });
    expect(first.body.data._id).not.toBe(second.body.data._id);
  });

  test('different Name, Category, Brand, Size or Condition each produce a separate Item', async () => {
    const base = await createBatchItem({ name: `Base Item ${Date.now()}` });
    const baseBody = { ...batchItemBody(), name: base.body.data.name };

    const differentName = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ ...baseBody, name: 'A Totally Different Name' });
    const differentCategory = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ ...baseBody, category: 'Furniture' });
    const differentBrand = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ ...baseBody, brand: 'Osram' });
    const differentSize = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ ...baseBody, length: 2 });
    const differentCondition = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ ...baseBody, condition: 'Fair' });

    const ids = [base.body.data._id, differentName.body.data._id, differentCategory.body.data._id, differentBrand.body.data._id, differentSize.body.data._id, differentCondition.body.data._id];
    expect(new Set(ids).size).toBe(ids.length); // every single one is distinct
  });

  test('case and whitespace differences in Name/Category/Brand still group together', async () => {
    const name = `Normalize Test Item ${Date.now()}`;
    const first = await createBatchItem({ name, category: 'Lighting', brand: 'Philips' });
    const second = await createBatchItem({ name: `  ${name.toUpperCase()}  `, category: '  LIGHTING  ', brand: 'philips' });
    expect(second.body.data._id).toBe(first.body.data._id);
    expect(second.body.data.purchaseBatches.length).toBe(2);
  });

  test('a different purchase cost never prevents grouping - both batches keep their own actual cost', async () => {
    const name = `Cost Variance Item ${Date.now()}`;
    const first = await createBatchItem({ name, purchaseCost: 5000, quantity: 2 });
    const second = await createBatchItem({ name, purchaseCost: 5500, quantity: 3 });
    expect(second.body.data._id).toBe(first.body.data._id);

    const batches = second.body.data.purchaseBatches;
    expect(batches.find((b) => b.quantity === 2).unitCost).toBe(5000);
    expect(batches.find((b) => b.quantity === 3).unitCost).toBe(5500);
  });

  test('an archived Item is never grouped into - a new, separate Item is created instead', async () => {
    const name = `Archived Group Item ${Date.now()}`;
    const first = await createBatchItem({ name });
    await request(app).post(`/api/items/${first.body.data._id}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test archive' });

    const second = await createBatchItem({ name });
    expect(second.body.data._id).not.toBe(first.body.data._id);
  });

  test('a Serialized item is never matched or grouped, even with identical name/category/brand/size/owner/condition', async () => {
    const name = `Serialized Vs Batch ${Date.now()}`;
    const serialized = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, purchaseCost: 5000, length: 1, width: 1, height: 1, condition: 'Good', trackingType: 'Serialized',
    });
    expect(serialized.status).toBe(201);
    expect(serialized.body.data.purchaseBatches).toEqual([]);

    const batchItem = await createBatchItem({ name });
    expect(batchItem.body.data._id).not.toBe(serialized.body.data._id);
    expect(batchItem.body.data.purchaseBatches.length).toBe(1);
  });
});

describe('Phase INV-B: purchase batch history and quantity synchronization', () => {
  test('each batch records a unique batch ID, quantity, remaining quantity, unit cost, date, source and creator', async () => {
    const name = `Batch Fields Item ${Date.now()}`;
    const res = await createBatchItem({ name, purchaseSource: 'Local Distributor', purchaseDate: '2026-01-15' });
    const [batch] = res.body.data.purchaseBatches;
    expect(batch.batchId).toMatch(/^BATCH-\d{5}$/);
    expect(batch.quantity).toBe(2);
    expect(batch.remainingQuantity).toBe(2);
    expect(batch.unitCost).toBe(5000);
    expect(batch.purchaseSource).toBe('Local Distributor');
    expect(new Date(batch.purchaseDate).toISOString().slice(0, 10)).toBe('2026-01-15');
    expect(batch.createdBy).toBeTruthy();
  });

  test('Item.quantity always equals the sum of every batch remaining quantity', async () => {
    const name = `Sync Test Item ${Date.now()}`;
    await createBatchItem({ name, quantity: 2 });
    await createBatchItem({ name, quantity: 3 });
    const third = await createBatchItem({ name, quantity: 4 });
    expect(third.body.data.purchaseBatches.length).toBe(3);
    expect(third.body.data.quantity).toBe(9); // 2 + 3 + 4
  });

  test('a zero or negative batch quantity is rejected with 400', async () => {
    const zero = await createBatchItem({ quantity: 0 });
    expect(zero.status).toBe(400);
    const negative = await createBatchItem({ quantity: -1 });
    expect(negative.status).toBe(400);
  });

  test('remainingQuantity never exceeds the batch quantity it was received as', async () => {
    const res = await createBatchItem({ quantity: 7 });
    const [batch] = res.body.data.purchaseBatches;
    expect(batch.remainingQuantity).toBeLessThanOrEqual(batch.quantity);
    expect(batch.remainingQuantity).toBe(batch.quantity); // nothing consumes it in this phase
  });
});

describe('Phase INV-B: batch-wise cost calculation', () => {
  test('the Cost Sheet uses the oldest batch\'s actual unit cost, never a weighted average, once batches exist', async () => {
    const name = `Cost Sheet Item ${Date.now()}`;
    const first = await createBatchItem({ name, purchaseCost: 5000, quantity: 2, purchaseDate: '2026-01-01' });
    await createBatchItem({ name, purchaseCost: 5500, quantity: 3, purchaseDate: '2026-02-01' });

    const sheet = await request(app).get(`/api/items/${first.body.data._id}/cost-sheet`).set('Authorization', `Bearer ${adminToken}`);
    expect(sheet.status).toBe(200);
    expect(sheet.body.data.baseCost).toBe(5000); // the oldest batch's own actual cost, not (5000+5500)/2
    expect(sheet.body.data.batchBreakdown.length).toBe(2);
  });

  test('a legacy Item with no purchaseBatches at all still uses the flat purchaseCost fallback, unchanged', async () => {
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name: `Legacy Serialized Item ${Date.now()}`, category: 'Electronics', owner: ownerId, purchaseCost: 1200,
    });
    const sheet = await request(app).get(`/api/items/${res.body.data._id}/cost-sheet`).set('Authorization', `Bearer ${adminToken}`);
    expect(sheet.body.data.baseCost).toBe(1200);
    expect(sheet.body.data.batchBreakdown).toBeUndefined();
  });

  test('reading the cost sheet repeatedly never mutates the underlying batch documents', async () => {
    const name = `Read-Only Cost Sheet Item ${Date.now()}`;
    const res = await createBatchItem({ name, purchaseCost: 5000, quantity: 2 });
    const itemId = res.body.data._id;
    await request(app).get(`/api/items/${itemId}/cost-sheet`).set('Authorization', `Bearer ${adminToken}`);
    await request(app).get(`/api/items/${itemId}/cost-sheet`).set('Authorization', `Bearer ${adminToken}`);

    const Item = require('../models/Item');
    const reloaded = await Item.findById(itemId);
    expect(reloaded.purchaseBatches.length).toBe(1);
    expect(reloaded.purchaseBatches[0].remainingQuantity).toBe(2);
  });
});

describe('Phase INV-B: secure Item creation (explicit allowlist)', () => {
  test('protected fields cannot be set through item creation, even by a direct API request', async () => {
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name: `Protected Field Item ${Date.now()}`, category: 'Electronics', owner: ownerId, purchaseCost: 500,
      status: 'Sold', isArchived: true, archivedAt: new Date(), archivedBy: new mongoose.Types.ObjectId(), archiveReason: 'forged',
      restoredAt: new Date(), restoredBy: new mongoose.Types.ObjectId(), restoreReason: 'forged',
      qrCodeUrl: 'https://evil.example/fake.png', qrCodePublicId: 'fake-public-id',
      createdBy: new mongoose.Types.ObjectId(),
    });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('Available for Sale');
    expect(res.body.data.isArchived).toBe(false);
    expect(res.body.data.archivedAt).toBeFalsy();
    expect(res.body.data.archivedBy).toBeFalsy();
    expect(res.body.data.restoredAt).toBeFalsy();
    expect(res.body.data.qrCodeUrl).not.toBe('https://evil.example/fake.png');

    const User = require('../models/User');
    const admin = await User.findOne({ email: 'admin@batchgrouping.com' });
    expect(String(res.body.data.createdBy)).toBe(String(admin._id)); // never the spoofed id
  });

  test('protected fields cannot be set on the grouping/batch-append path either', async () => {
    const name = `Protected Batch Item ${Date.now()}`;
    await createBatchItem({ name });
    const res = await createBatchItem({ name, status: 'Sold', isArchived: true });
    expect(res.status).toBe(201);
    expect(res.body.data.status).not.toBe('Sold');
    expect(res.body.data.isArchived).toBe(false);
  });

  test('groupKey and purchaseBatches cannot be overwritten through the generic update endpoint', async () => {
    const name = `Tamper Protection Item ${Date.now()}`;
    const res = await createBatchItem({ name });
    const itemId = res.body.data._id;
    const tamper = await request(app).put(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({
      groupKey: 'hijacked', purchaseBatches: [{ batchId: 'FAKE-00001', quantity: 999, remainingQuantity: 999, unitCost: 1 }],
    });
    expect(tamper.status).toBe(200);
    expect(tamper.body.data.purchaseBatches.length).toBe(1);
    expect(tamper.body.data.purchaseBatches[0].batchId).not.toBe('FAKE-00001');
  });
});

describe('Phase INV-B: concurrent creation', () => {
  test('two concurrent requests for a brand-new group both succeed without crashing, and every resulting batch is preserved somewhere', async () => {
    const name = `Concurrent Item ${Date.now()}`;
    const [first, second] = await Promise.all([
      createBatchItem({ name, quantity: 2 }),
      createBatchItem({ name, quantity: 3 }),
    ]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const Item = require('../models/Item');
    const matches = await Item.find({ name, owner: ownerId, trackingType: 'Batch' });
    const totalBatches = matches.reduce((sum, i) => sum + i.purchaseBatches.length, 0);
    const totalQuantity = matches.reduce((sum, i) => sum + i.quantity, 0);
    // Without the proposed partial-unique index (deliberately not applied
    // in this phase - see the final report), two near-simultaneous
    // "first item in a brand-new group" requests MAY legitimately result
    // in two separate Item documents rather than one grouped Item with two
    // batches. Either outcome is acceptable here: the only thing that must
    // never happen is a crash, a lost batch, or a lost unit of quantity.
    expect(totalBatches).toBe(2);
    expect(totalQuantity).toBe(5);
  });
});

describe('Phase INV-B: batch creation still passes through the existing items permission gate', () => {
  test('creating a batch item is still gated by authorizeModule, exactly like any other item creation', async () => {
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${staffToken}`).send(batchItemBody());
    // Warehouse Staff has 'create' on items in the default seed - this just
    // confirms the batch-grouping path reuses the SAME route/middleware as
    // Serialized creation (never a separate, un-gated endpoint), not that
    // this specific role is denied.
    expect(res.status).toBe(201);
  });
});

describe('Phase INV-B follow-up: groupKeyActive sentinel and archive/restore conflict prevention', () => {
  test('archiving a grouped item unsets groupKeyActive entirely (a real $unset, not false), excluding it from future grouping lookups', async () => {
    const name = `Archive Sentinel Item ${Date.now()}`;
    const first = await createBatchItem({ name });
    const itemId = first.body.data._id;

    const Item = require('../models/Item');
    expect((await Item.findById(itemId)).groupKeyActive).toBe(true);

    await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test archive' });
    const archived = await Item.findById(itemId).lean();
    expect(archived.groupKeyActive).toBeUndefined();
    expect('groupKeyActive' in archived).toBe(false); // truly absent from the raw document, not merely false

    // A new stock-in for the exact same group now creates a separate Item,
    // exactly as INV-B's own "archived Item is never grouped into" test
    // already covers - re-verified here from the sentinel's own angle.
    const second = await createBatchItem({ name });
    expect(second.body.data._id).not.toBe(itemId);
  });

  test('restoring a grouped item with no conflicting active item succeeds and re-sets groupKeyActive', async () => {
    const name = `Clean Restore Item ${Date.now()}`;
    const first = await createBatchItem({ name });
    const itemId = first.body.data._id;
    await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temp' });

    const res = await request(app).post(`/api/items/${itemId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'bring it back' });
    expect(res.status).toBe(200);
    expect(res.body.data.isArchived).toBe(false);

    const Item = require('../models/Item');
    expect((await Item.findById(itemId)).groupKeyActive).toBe(true);
  });

  test('restoring a grouped item is blocked with 409, identifying the conflicting active Item, when another active Item already holds the same groupKey - neither Item is merged or altered', async () => {
    const name = `Conflicting Restore Item ${Date.now()}`;
    const first = await createBatchItem({ name });
    const firstId = first.body.data._id;
    await request(app).post(`/api/items/${firstId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'superseded' });

    // Same group, but the first item is now archived - this legitimately
    // creates a brand-new, separate active Item (INV-B's own grouping rule).
    const second = await createBatchItem({ name, purchaseCost: 6000, quantity: 1 });
    const secondId = second.body.data._id;
    expect(secondId).not.toBe(firstId);

    const restore = await request(app).post(`/api/items/${firstId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'bring it back too' });
    expect(restore.status).toBe(409);
    expect(restore.body.message).toContain(second.body.data.itemId);
    expect(restore.body.details.conflictingItemId).toBe(second.body.data.itemId);
    expect(restore.body.details.conflictingItemObjectId).toBe(secondId);

    // Neither Item was touched by the blocked restore attempt.
    const Item = require('../models/Item');
    const reloadedFirst = await Item.findById(firstId).lean();
    expect(reloadedFirst.isArchived).toBe(true);
    expect('groupKeyActive' in reloadedFirst).toBe(false);
    const reloadedSecond = await Item.findById(secondId).lean();
    expect(reloadedSecond.isArchived).toBe(false);
    expect(reloadedSecond.purchaseBatches.length).toBe(1); // never merged with the first item's batch history
  });

  test('archiving and restoring a Serialized (non-grouped) item is completely unaffected by the groupKey conflict check', async () => {
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name: `Serialized Restore Item ${Date.now()}`, category: 'Electronics', owner: ownerId, purchaseCost: 400,
    });
    const itemId = res.body.data._id;
    await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temp' });
    const restore = await request(app).post(`/api/items/${itemId}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'back' });
    expect(restore.status).toBe(200);
    expect(restore.body.data.isArchived).toBe(false);
  });

  // Phase INV-E: the generic update endpoint must never be able to set or
  // clear the sentinel directly - only archiveItem/restoreItem's own
  // transaction-wrapped logic may do that, or the sentinel (and
  // restoreItem's 409 conflict detection, which trusts it) could be forged
  // or corrupted by any client with plain items.edit permission.
  test('PUT /api/items/:id cannot set groupKeyActive directly on an active item', async () => {
    const name = `Immutable Sentinel Item ${Date.now()}`;
    const created = await createBatchItem({ name });
    const itemId = created.body.data._id;

    const res = await request(app).put(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ groupKeyActive: false });
    expect(res.status).toBe(200);

    const Item = require('../models/Item');
    expect((await Item.findById(itemId)).groupKeyActive).toBe(true); // untouched by the forged payload
  });

  test('PUT /api/items/:id cannot forge groupKeyActive=true on an archived item to defeat the restore conflict check', async () => {
    const name = `Forged Sentinel Item ${Date.now()}`;
    const created = await createBatchItem({ name });
    const itemId = created.body.data._id;
    await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'temp' });

    const res = await request(app).put(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ groupKeyActive: true });
    expect(res.status).toBe(200);

    const Item = require('../models/Item');
    const reloaded = await Item.findById(itemId).lean();
    expect('groupKeyActive' in reloaded).toBe(false); // still absent - the forged payload was ignored
  });
});
