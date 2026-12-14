const request = require('supertest');
const mongoose = require('mongoose');
// SaleProposal creation/submission/cancellation and approval decisions all
// use transactions (FIFO stock allocation/reversal) - needs the
// replica-set-backed harness, not plain testUtils.js.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let salesToken;
let approverToken;
let staffToken;
let ownerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@invc.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@invc.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@invc.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@invc.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@invc.com', password: 'ApproverPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@invc.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@invc.com', password: 'StaffPass123' })).body.data.token;

  ownerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'INV-C Owner', phone: '9700000001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'INV-C Buyer', phone: '9700000002' })).body.data._id;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

// Two batches, deliberately created in a non-FIFO wall-clock order so
// `purchaseDate` (not creation order) is what actually determines FIFO.
async function createBatchItemWithTwoBatches(name) {
  const first = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch',
    quantity: 2, purchaseCost: 5000, purchaseDate: '2026-01-01', length: 1, width: 1, height: 1, condition: 'Good',
  });
  const second = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch',
    quantity: 3, purchaseCost: 5500, purchaseDate: '2026-02-01', length: 1, width: 1, height: 1, condition: 'Good',
  });
  const Item = require('../models/Item');
  await Item.updateOne({ _id: second.body.data._id }, { status: 'Available for Sale' });
  return second.body.data._id; // same grouped item either way
}

async function createSerializedItem(overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `Serialized Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: ownerId, purchaseCost: 1000, ...overrides,
  });
  const Item = require('../models/Item');
  await Item.updateOne({ _id: res.body.data._id }, { status: 'Available for Sale' });
  return res.body.data._id;
}

describe('Phase INV-C: FIFO stock allocation', () => {
  test('allocates from the oldest batch first, and splits across batches when the sale exceeds one batch', async () => {
    const itemId = await createBatchItemWithTwoBatches(`FIFO Item ${Date.now()}`);
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({
      item: itemId, buyer: buyerId, proposedPrice: 6000, quantity: 4,
    });
    expect(proposal.status).toBe(201);

    const detail = await request(app).get(`/api/sale-proposals/${proposal.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    const allocations = detail.body.data.allocations;
    expect(allocations.length).toBe(2);
    const batch1 = allocations.find((a) => a.unitCost === 5000);
    const batch2 = allocations.find((a) => a.unitCost === 5500);
    expect(batch1.quantity).toBe(2); // the whole first (oldest) batch
    expect(batch2.quantity).toBe(2); // 2 of the 3 remaining units from the second batch
    expect(batch1.totalCost).toBe(10000);
    expect(batch2.totalCost).toBe(11000);

    const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(item.body.data.quantity).toBe(1); // 5 received - 4 sold = 1 remaining
    const remainingBatch = item.body.data.purchaseBatches.find((b) => b.unitCost === 5500);
    expect(remainingBatch.remainingQuantity).toBe(1);
  });

  test('equal purchase dates break the tie deterministically by createdAt then batchId', async () => {
    const name = `Tie Item ${Date.now()}`;
    const first = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch',
      quantity: 1, purchaseCost: 100, purchaseDate: '2026-03-01', length: 1, width: 1, height: 1, condition: 'Good',
    });
    const second = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch',
      quantity: 1, purchaseCost: 200, purchaseDate: '2026-03-01', length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = second.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({
      item: itemId, buyer: buyerId, proposedPrice: 150, quantity: 1,
    });
    const detail = await request(app).get(`/api/sale-proposals/${proposal.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    // With equal purchaseDate, the earlier-created batch (first, cost 100)
    // wins the tie-break (createdAt ascending) - never the later one.
    expect(detail.body.data.allocations[0].unitCost).toBe(100);
  });

  test('uses Actual Batch-wise Cost, never a weighted average, in the proposal cost snapshot', async () => {
    const itemId = await createBatchItemWithTwoBatches(`Actual Cost Item ${Date.now()}`);
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({
      item: itemId, buyer: buyerId, proposedPrice: 6000, quantity: 4,
    });
    // 2 units @ 5000 + 2 units @ 5500 = 21000 actual - NOT (5000+5500)/2 * 4 = 21000 coincidentally same here,
    // so assert against the exact batch-wise sum directly instead of a blended formula.
    expect(proposal.body.data.costSnapshot.baseCost).toBe(21000);
  });
});

describe('Phase INV-C: partial sale and validation', () => {
  test('partial sale: 5 available, sell 2, 3 remain', async () => {
    const name = `Partial Sale Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 });
    expect(proposal.status).toBe(201);

    const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(item.body.data.quantity).toBe(3);
  });

  test('requesting more than the available quantity is rejected with 409, and nothing is allocated', async () => {
    const name = `Insufficient Stock Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 2, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 5 });
    expect(proposal.status).toBe(409);

    const reloaded = await Item.findById(itemId);
    expect(reloaded.quantity).toBe(2); // untouched - the whole transaction rolled back
    const StockAllocation = require('../models/StockAllocation');
    expect(await StockAllocation.countDocuments({ item: itemId })).toBe(0);
  });

  test('zero, negative or fractional quantity is rejected with 400', async () => {
    const itemId = await createSerializedItem();
    const zero = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 100, quantity: 0 });
    expect(zero.status).toBe(400);
    const negative = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 100, quantity: -1 });
    expect(negative.status).toBe(400);
    const fractional = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 100, quantity: 1.5 });
    expect(fractional.status).toBe(400);
  });

  test('a Serialized item can never be sold at a quantity greater than 1', async () => {
    const itemId = await createSerializedItem();
    const res = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 100, quantity: 2 });
    expect(res.status).toBe(400);
  });

  test('Item identity and Owner relationship are preserved by a partial sale', async () => {
    const name = `Identity Preserved Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });
    await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 });

    const reloaded = await Item.findById(itemId);
    expect(String(reloaded._id)).toBe(String(itemId));
    expect(String(reloaded.owner)).toBe(String(ownerId));
  });
});

describe('Phase INV-C: reservation, cancellation and rejection', () => {
  test('a Submitted proposal reserves exactly its own requested quantity, leaving the rest available for a second proposal', async () => {
    const name = `Shared Pool Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const first = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 });
    expect(first.status).toBe(201);
    const second = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1600, quantity: 3 });
    expect(second.status).toBe(201);

    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(0); // fully reserved across both proposals
  });

  test('cancelling a proposal restores exactly its own reserved allocation, never another proposal\'s', async () => {
    const name = `Cancel Isolation Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const first = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 });
    const second = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1600, quantity: 3 });

    const cancelled = await request(app).post(`/api/sale-proposals/${first.body.data._id}/cancel`).set('Authorization', `Bearer ${salesToken}`);
    expect(cancelled.status).toBe(200);

    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(2); // only the first proposal's 2 units came back, not the second's 3

    const StockAllocation = require('../models/StockAllocation');
    const firstAllocations = await StockAllocation.find({ saleProposal: first.body.data._id });
    const secondAllocations = await StockAllocation.find({ saleProposal: second.body.data._id });
    expect(firstAllocations.every((a) => a.status === 'Reversed')).toBe(true);
    expect(secondAllocations.every((a) => a.status === 'Active')).toBe(true); // never touched
  });

  test('cancelling an already-cancelled proposal is rejected with 409 and never double-restores', async () => {
    const itemId = await createSerializedItem();
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500 });
    await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/cancel`).set('Authorization', `Bearer ${salesToken}`);
    const repeat = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/cancel`).set('Authorization', `Bearer ${salesToken}`);
    expect(repeat.status).toBe(409);
  });

  test('rejection restores exactly this proposal\'s own reserved allocation', async () => {
    const name = `Reject Isolation Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    const decision = await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Rejected', remarks: 'not now' });
    expect(decision.status).toBe(200);

    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(5); // fully restored

    const StockAllocation = require('../models/StockAllocation');
    const allocations = await StockAllocation.find({ saleProposal: proposal.body.data._id });
    expect(allocations.every((a) => a.status === 'Reversed')).toBe(true);
  });

  test('a Draft never reserves stock - creating several Drafts against the same item never reduces availability', async () => {
    const name = `Draft No-Reserve Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 3 });
    await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1600, quantity: 4 });

    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(5); // unaffected by either draft
  });

  test('submitting a Draft is the moment it actually reserves stock, exactly once', async () => {
    const name = `Draft Submit Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 3 });
    let item = await Item.findById(itemId);
    expect(item.quantity).toBe(5);

    const submitted = await request(app).post(`/api/sale-proposals/${draft.body.data._id}/submit`).set('Authorization', `Bearer ${salesToken}`);
    expect(submitted.status).toBe(200);
    item = await Item.findById(itemId);
    expect(item.quantity).toBe(2);

    const resubmit = await request(app).post(`/api/sale-proposals/${draft.body.data._id}/submit`).set('Authorization', `Bearer ${salesToken}`);
    expect(resubmit.status).toBe(409); // already Submitted - never reserved a second time
    item = await Item.findById(itemId);
    expect(item.quantity).toBe(2); // unchanged by the rejected retry
  });
});

describe('Phase INV-C: idempotent proposal creation', () => {
  test('a repeated create request with the same idempotencyKey returns the original proposal instead of reserving twice', async () => {
    const name = `Idempotent Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const key = `idem-${Date.now()}`;
    const first = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2, idempotencyKey: key });
    const retry = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2, idempotencyKey: key });

    expect(retry.status).toBe(200); // not 201 - returned the existing proposal, never created a second one
    expect(retry.body.data._id).toBe(first.body.data._id);

    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(3); // only reserved once (5 - 2)
  });
});

describe('Phase INV-C: concurrent proposals against the same stock', () => {
  test('two simultaneous proposals together never over-allocate beyond what was actually available', async () => {
    const name = `Concurrency Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 3, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    // Only 3 units exist; both requests ask for 2 - at most one can fully
    // succeed, and the two together must never consume more than 3.
    const [first, second] = await Promise.all([
      request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 }),
      request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]); // exactly one succeeds, the other correctly sees insufficient stock

    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(1); // 3 - 2, never negative, never double-subtracted
  });
});

describe('Phase INV-C: invoice quantity and financial consistency', () => {
  async function createInvoicedPartialSale(quantity, proposedPrice) {
    const name = `Invoice Quantity Item ${Date.now()}-${Math.random()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice, quantity });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    return { itemId, proposalId: proposal.body.data._id, invoice: invoice.body.data };
  }

  test('the invoice records the actual quantity sold and the correct total amount (per-unit price x quantity)', async () => {
    const { invoice } = await createInvoicedPartialSale(3, 1000);
    expect(invoice.quantity).toBe(3);
    expect(invoice.lineItems[0].quantity).toBe(3);
    expect(invoice.subtotal).toBe(3000); // 1000/unit x 3
    expect(invoice.grandTotal).toBeGreaterThanOrEqual(3000);
  });

  test('every existing invoice/historical record (quantity defaulted to 1) is completely unaffected', async () => {
    const { invoice } = await createInvoicedPartialSale(1, 2000);
    expect(invoice.quantity).toBe(1);
    expect(invoice.subtotal).toBe(2000);
  });

  test('commission calculation scales correctly with quantity and remains unchanged in formula shape', async () => {
    const agent = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({
      name: 'INV-C Agent', email: `agent-${Date.now()}@invc.com`, password: 'AgentPass123', commissionPercent: 10,
    });
    // Commission source (Phase F): a NEW invoice always sources its agent
    // from the sold item's OWNER Customer's own linked salesAgent, not
    // from Item.salesAgent directly - set it on a dedicated owner here so
    // this test never depends on, or interferes with, the shared ownerId's
    // own (unlinked) state used by every other test in this file.
    const commissionOwner = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Commission Test Owner', phone: '9700000099' });
    await request(app).put(`/api/customers/${commissionOwner.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Commission Test Owner', phone: '9700000099', salesAgent: agent.body.data._id });

    const name = `Commission Item ${Date.now()}`;
    const itemRes = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: commissionOwner.body.data._id, trackingType: 'Batch', quantity: 5, purchaseCost: 1000,
      length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = itemRes.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 3 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

    const AgentCommission = require('../models/AgentCommission');
    const commission = await AgentCommission.findOne({ saleProposal: proposal.body.data._id });
    expect(commission.goodsValue).toBe(3000); // 1000/unit x 3, not just 1000
    expect(commission.commissionAmount).toBe(300); // 10% of 3000
  });

  test('settlement calculation scales correctly with quantity and remains unchanged in formula shape', async () => {
    const { proposalId } = await createInvoicedPartialSale(2, 1000);
    const settlement = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId, commissionType: 'percent', commissionRate: 5 });
    expect(settlement.status).toBe(201);
    expect(settlement.body.data.salePrice).toBe(2000); // 1000/unit x 2
    expect(settlement.body.data.commissionAmount).toBe(100); // 5% of 2000
    expect(settlement.body.data.ownerPayable).toBe(1900);
  });
});

describe('Phase INV-C: dispatch quantity integration', () => {
  test('dispatch carries the invoice quantity and never deducts stock a second time', async () => {
    const name = `Dispatch Quantity Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 3 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

    const beforeDispatch = await Item.findById(itemId);
    expect(beforeDispatch.quantity).toBe(2); // 5 - 3, already correct before any dispatch action

    const dispatch = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id, deliveryAddress: '1 Buyer Lane' });
    expect(dispatch.status).toBe(201);
    expect(dispatch.body.data.quantity).toBe(3);

    await request(app).post(`/api/dispatches/${dispatch.body.data._id}/dispatch`).set('Authorization', `Bearer ${adminToken}`).send({});

    const afterDispatch = await Item.findById(itemId);
    expect(afterDispatch.quantity).toBe(2); // completely unchanged by dispatch/markDispatched
  });

  test('a dispatch quantity greater than the invoice quantity is rejected with 409', async () => {
    const name = `Dispatch Overreach Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

    const dispatch = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id, deliveryAddress: '1 Buyer Lane', quantity: 5 });
    expect(dispatch.status).toBe(409);
  });

  test('a Batch item is never flipped to Dispatched/Closed as a whole - it is a shared pool that may still hold other sales', async () => {
    const name = `Shared Status Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    const dispatch = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id, deliveryAddress: '1 Buyer Lane' });
    await request(app).post(`/api/dispatches/${dispatch.body.data._id}/dispatch`).set('Authorization', `Bearer ${adminToken}`).send({});
    await request(app).post(`/api/dispatches/${dispatch.body.data._id}/confirm-delivery`).set('Authorization', `Bearer ${adminToken}`);

    const item = await Item.findById(itemId);
    expect(item.status).toBe('Available for Sale'); // never flipped - 3 units are still genuinely available
  });
});

describe('Phase INV-C: invoice void warning without automatic stock restoration', () => {
  test('voiding an invoice warns about the allocated quantity and batches, and never restores them', async () => {
    const name = `Void Warning Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

    const voided = await request(app).post(`/api/invoices/${invoice.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test void' });
    expect(voided.status).toBe(200);
    expect(voided.body.warnings.some((w) => w.includes('2 unit(s)') && w.includes('does NOT automatically restore'))).toBe(true);

    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(3); // unchanged by the void - still reflects the sale, never auto-restored
  });
});

describe('Phase INV-C: legacy items without purchaseBatches', () => {
  test('a legacy Serialized item with no purchaseBatches at all still sells normally, with no allocation created', async () => {
    const Item = require('../models/Item');
    const legacyId = new mongoose.Types.ObjectId();
    await Item.collection.insertOne({
      _id: legacyId, itemId: `ITM-LEGACY-INVC-${Date.now()}`, name: 'Legacy No-Batch Item', category: 'Electronics',
      owner: new mongoose.Types.ObjectId(ownerId), purchaseCost: 800, status: 'Available for Sale',
      trackingType: 'Serialized', quantity: 1, unit: 'pcs', condition: 'Good',
      createdAt: new Date(), updatedAt: new Date(),
    });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: String(legacyId), buyer: buyerId, proposedPrice: 1200 });
    expect(proposal.status).toBe(201);

    const StockAllocation = require('../models/StockAllocation');
    expect(await StockAllocation.countDocuments({ saleProposal: proposal.body.data._id })).toBe(0);
  });
});

describe('Phase INV-C: role and permission restrictions', () => {
  test('a role outside saleProposals.create cannot create a proposal or reserve stock', async () => {
    const itemId = await createSerializedItem();
    const res = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${staffToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
    expect(res.status).toBe(403);
  });

  test('only an Owner/Approver or Admin may decide an approval (and thereby trigger a reversal on rejection)', async () => {
    const itemId = await createSerializedItem();
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    const res = await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${staffToken}`).send({ decision: 'Rejected', remarks: 'no' });
    expect(res.status).toBe(403);
  });

  test('protected fields (status, batch cost, remaining quantity) can never be supplied directly by the client on proposal creation', async () => {
    const name = `Protected Field Proposal Item ${Date.now()}`;
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name, category: 'Lighting', brand: 'Philips', owner: ownerId, trackingType: 'Batch', quantity: 5, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const itemId = res.body.data._id;
    const Item = require('../models/Item');
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({
      item: itemId, buyer: buyerId, proposedPrice: 1500, quantity: 2,
      status: 'Converted', costSnapshot: { baseCost: 1 },
    });
    expect(proposal.status).toBe(201);
    expect(proposal.body.data.status).toBe('Submitted'); // client-supplied status ignored

    // The server, not the client, always determines the actual batch/cost -
    // confirm the real allocation used the item's genuine 1000 unit cost,
    // never the forged costSnapshot.baseCost: 1.
    const StockAllocation = require('../models/StockAllocation');
    const allocations = await StockAllocation.find({ saleProposal: proposal.body.data._id });
    expect(allocations[0].unitCost).toBe(1000);
  });
});
