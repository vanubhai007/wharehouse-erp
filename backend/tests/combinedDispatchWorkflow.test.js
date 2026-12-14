// Phase 6: Combined Dispatch Workflow - one Master Dispatch per Combined
// Invoice, wrapping N ordinary per-(proposal,item) Dispatch documents.
// Covers multi-owner dispatch, one-master-per-invoice, traceability,
// duplicate prevention, invalid/mismatched rejection, no second stock
// deduction, atomic rollback, full status lifecycle, legacy compatibility,
// and permission enforcement.
const request = require('supertest');
const mongoose = require('mongoose');
const Item = require('../models/Item');
const Dispatch = require('../models/Dispatch');
const CombinedDispatch = require('../models/CombinedDispatch');
const Invoice = require('../models/Invoice');
const Expense = require('../models/Expense');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken; // Accounts has no 'dispatch' module access by default - unauthorized for this feature
let customerA, customerB;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@combdispatch.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@combdispatch.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@combdispatch.com', password: 'AccountsPass123' })).body.data.token;

  customerA = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Dispatch Owner A', phone: `9${Date.now()}`.slice(0, 10) })).body.data._id;
  customerB = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Dispatch Owner B', phone: `9${Date.now() + 1}`.slice(0, 10) })).body.data._id;

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Dispatch Buyer', phone: `9${Date.now()}`.slice(0, 10) });
  buyerId = buyer.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeItem(owner, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `DispatchItem ${Date.now()}-${Math.random()}`, category: 'Electronics', owner, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

function createCombinedDispatch(body, token = adminToken) {
  return request(app).post('/api/combined-dispatches').set('Authorization', `Bearer ${token}`).send(body);
}

describe('Multi-owner Combined Dispatch', () => {
  test('one Combined Invoice (2 owners) produces exactly one Master Dispatch wrapping 2 ordinary Dispatches', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 5000 }, { item: itemB._id, proposedPrice: 3000 }],
    });
    const invoiceId = invoiceRes.body.data._id;
    const [proposalA, proposalB] = invoiceRes.body.data.saleProposals;

    const res = await createCombinedDispatch({ invoice: invoiceId, deliveryAddress: '123 Main St' });
    expect(res.status).toBe(201);
    expect(res.body.data.dispatches).toHaveLength(2);

    const underlying = await Dispatch.find({ _id: { $in: res.body.data.dispatches } });
    expect(underlying).toHaveLength(2);
    const byItem = Object.fromEntries(underlying.map((d) => [String(d.item), d]));
    expect(byItem[itemA._id].saleProposal.toString()).toBe(proposalA);
    expect(byItem[itemB._id].saleProposal.toString()).toBe(proposalB);

    const combinedCount = await CombinedDispatch.countDocuments({ invoice: invoiceId });
    expect(combinedCount).toBe(1);
  });

  test('a second create request for the same invoice returns the existing Master Dispatch (idempotent, no duplicate)', async () => {
    const itemA = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 1000 });
    const invoiceId = invoiceRes.body.data._id;

    const first = await createCombinedDispatch({ invoice: invoiceId, deliveryAddress: 'Addr 1' });
    const second = await createCombinedDispatch({ invoice: invoiceId, deliveryAddress: 'Addr 2 (ignored)' });
    expect(second.status).toBe(201);
    expect(second.body.data._id).toBe(first.body.data._id);

    const count = await CombinedDispatch.countDocuments({ invoice: invoiceId });
    expect(count).toBe(1);
  });

  test('the real database unique index rejects a second CombinedDispatch for the same invoice, bypassing the controller entirely', async () => {
    const invoiceId = new mongoose.Types.ObjectId();
    const base = { dispatchNumber: `CD-TEST-${Date.now()}`, invoice: invoiceId, buyer: new mongoose.Types.ObjectId(), deliveryAddress: 'X', createdBy: new mongoose.Types.ObjectId() };
    await CombinedDispatch.create(base);
    await expect(CombinedDispatch.create({ ...base, dispatchNumber: `CD-TEST2-${Date.now()}` })).rejects.toMatchObject({ code: 11000 });
  });
});

describe('Invalid/mismatched rejection and no second stock deduction', () => {
  test('a sale proposal not yet Converted blocks the entire dispatch', async () => {
    const item = await makeItem(customerA);
    await request(app).put(`/api/items/${item._id}`).set('Authorization', `Bearer ${adminToken}`); // no-op, just ensure item exists
    // Create a Quotation (never Converted) to get an Invoice-shaped doc with no real proposal behind it is awkward;
    // instead directly corrupt an existing proposal's status after a real invoice exists, to prove the guard fires.
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const SaleProposal = require('../models/SaleProposal');
    await SaleProposal.updateOne({ _id: invoiceRes.body.data.saleProposal }, { status: 'Rejected' });

    const res = await createCombinedDispatch({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Addr' });
    expect(res.status).toBe(403);
    expect(await CombinedDispatch.countDocuments({ invoice: invoiceRes.body.data._id })).toBe(0);
  });

  test('a mismatched item/proposal line is rejected and nothing is created', async () => {
    const itemA = await makeItem(customerA);
    const otherItem = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA._id, buyer: buyerId, proposedPrice: 1000 });

    // Corrupt the invoice's own top-level item (what a legacy single-line
    // invoice's dispatch line actually reads - its lineItems never carry a
    // per-line saleProposal tag at all) to point at a different item than
    // its saleProposal actually covers - simulates the exact mismatch this
    // guard exists to catch (never reachable via real application flow).
    await Invoice.updateOne({ _id: invoiceRes.body.data._id }, { $set: { item: otherItem._id } });

    const res = await createCombinedDispatch({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Addr' });
    expect(res.status).toBe(409);
    expect(await Dispatch.countDocuments({ saleProposal: invoiceRes.body.data.saleProposal })).toBe(0);
    expect(await CombinedDispatch.countDocuments({ invoice: invoiceRes.body.data._id })).toBe(0);
  });

  test('stock/quantity is completely unaffected by Combined Dispatch creation (never deducted a second time)', async () => {
    const batchItem = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name: `BatchDispatchItem ${Date.now()}`, category: 'Electronics', owner: customerA, trackingType: 'Batch', quantity: 10, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good',
    });
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: batchItem.body.data._id, buyer: buyerId, proposedPrice: 500, quantity: 3 });
    const quantityAfterSale = (await Item.findById(batchItem.body.data._id)).quantity;

    await createCombinedDispatch({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Addr' });

    const quantityAfterDispatch = (await Item.findById(batchItem.body.data._id)).quantity;
    expect(quantityAfterDispatch).toBe(quantityAfterSale); // unchanged - dispatch never touches stock
  });

  test('atomic rollback: if one line fails, NOTHING is created - not even for the other, otherwise-valid line', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 1000 }, { item: itemB._id, proposedPrice: 1000 }],
    });
    const invoiceId = invoiceRes.body.data._id;
    const [, proposalBId] = invoiceRes.body.data.saleProposals;

    // Force line B's item to no longer exist, simulating an invalid line.
    await Item.deleteOne({ _id: itemB._id });

    const res = await createCombinedDispatch({ invoice: invoiceId, deliveryAddress: 'Addr' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await Dispatch.countDocuments({ saleProposal: { $in: invoiceRes.body.data.saleProposals } })).toBe(0); // line A's dispatch was rolled back too
    expect(await CombinedDispatch.countDocuments({ invoice: invoiceId })).toBe(0);
  });
});

describe('Dispatch status and delivery lifecycle (cascades to every underlying item/dispatch)', () => {
  test('schedule -> dispatch (with proportional logistics Expense) -> confirm delivery -> close, across both owners', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 1000, quantity: 1 }, { item: itemB._id, proposedPrice: 1000, quantity: 1 }],
    });
    const created = await createCombinedDispatch({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Addr', transporterName: 'FastShip' });
    const id = created.body.data._id;

    const scheduled = await request(app).post(`/api/combined-dispatches/${id}/schedule`).set('Authorization', `Bearer ${adminToken}`).send({ scheduledDate: '2026-01-10' });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.data.status).toBe('Scheduled');
    const underlyingScheduled = await Dispatch.find({ _id: { $in: created.body.data.dispatches } });
    expect(underlyingScheduled.every((d) => d.status === 'Scheduled')).toBe(true);

    const dispatched = await request(app).post(`/api/combined-dispatches/${id}/dispatch`).set('Authorization', `Bearer ${adminToken}`).send({ outboundLogisticsCost: 200 });
    expect(dispatched.status).toBe(200);
    expect(dispatched.body.data.status).toBe('Dispatched');
    const underlyingDispatched = await Dispatch.find({ _id: { $in: created.body.data.dispatches } });
    expect(underlyingDispatched.every((d) => d.status === 'Dispatched')).toBe(true);
    // Equal quantities (1 and 1) -> equal 100/100 split of the 200 total.
    expect(underlyingDispatched.every((d) => d.outboundLogisticsCost === 100)).toBe(true);
    const expenses = await Expense.find({ category: 'Outbound Logistics', item: { $in: [itemA._id, itemB._id] } });
    expect(expenses).toHaveLength(2);
    expect(expenses.every((e) => e.amount === 100)).toBe(true);

    const itemAAfterDispatch = await Item.findById(itemA._id);
    expect(itemAAfterDispatch.status).toBe('Dispatched');

    const delivered = await request(app).post(`/api/combined-dispatches/${id}/confirm-delivery`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(delivered.status).toBe(200);
    expect(delivered.body.data.status).toBe('Delivered');
    const itemAAfterDelivery = await Item.findById(itemA._id);
    expect(itemAAfterDelivery.status).toBe('Closed');

    const closed = await request(app).post(`/api/combined-dispatches/${id}/close`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(closed.status).toBe(200);
    expect(closed.body.data.status).toBe('Closed');
    const underlyingClosed = await Dispatch.find({ _id: { $in: created.body.data.dispatches } });
    expect(underlyingClosed.every((d) => d.status === 'Closed')).toBe(true);
  });
});

describe('Legacy single-owner compatibility', () => {
  test('a Combined Dispatch over a legacy single-item invoice behaves exactly like one Dispatch would', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const res = await createCombinedDispatch({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Addr' });
    expect(res.status).toBe(201);
    expect(res.body.data.dispatches).toHaveLength(1);

    const underlying = await Dispatch.findById(res.body.data.dispatches[0]);
    expect(underlying.saleProposal.toString()).toBe(invoiceRes.body.data.saleProposal);
    expect(underlying.item.toString()).toBe(item._id);
  });

  test('existing single-item createDispatch endpoint is completely unaffected', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const res = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: invoiceRes.body.data.saleProposal, deliveryAddress: 'Addr' });
    expect(res.status).toBe(201);
    expect(res.body.data.item).toBe(item._id);
  });
});

describe('Permission enforcement', () => {
  test('a role without dispatch.create permission cannot create a Combined Dispatch', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const res = await createCombinedDispatch({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Addr' }, accountsToken);
    expect(res.status).toBe(403);
    expect(await CombinedDispatch.countDocuments({ invoice: invoiceRes.body.data._id })).toBe(0);
  });
});
