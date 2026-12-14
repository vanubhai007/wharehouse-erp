// Bug fix regression suite: Item Permanent Delete dependency audit - see
// the prior read-only audit and the approved implementation it led to
// (deleteItem in itemController.js). Covers the two confirmed root causes:
//   (A) SaleProposal/Invoice/Settlement/AgentCommission dependency checks
//       were blind to a multi-item Owner-consolidated SaleProposal
//       (`items[]`) and a Multi-Owner Combined Invoice (`lineItems[]`) -
//       an item sold only that way could be permanently deleted while a
//       fully live Combined Invoice/group SaleProposal still referenced
//       it.
//   (B) The StockAllocation dependency check was status-blind (same bug
//       class as the original Invoice deletion deadlock) - any historical
//       Reversed row permanently blocked Item deletion with no resolution
//       path at all.
// Also covers: the new unconditional transaction wrapping the whole
// check-then-mutate flow, and that an Active allocation is never
// auto-reversed by Item deletion itself.
const request = require('supertest');
const mongoose = require('mongoose');
const Item = require('../models/Item');
const SaleProposal = require('../models/SaleProposal');
const StockAllocation = require('../models/StockAllocation');
const AgentCommission = require('../models/AgentCommission');
const Expense = require('../models/Expense');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let salesToken;
let adminUserId;
let customerA, customerB;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@itemdelfix.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;
  adminUserId = (await User.findOne({ email: 'admin@itemdelfix.com' }))._id;
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@itemdelfix.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@itemdelfix.com', password: 'SalesPass123' })).body.data.token;

  customerA = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'ItemDelFix Owner A', phone: `9${Date.now()}`.slice(0, 10) })).body.data._id;
  customerB = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'ItemDelFix Owner B', phone: `8${Date.now()}`.slice(0, 10) })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'ItemDelFix Buyer', phone: `7${Date.now()}`.slice(0, 10) })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeSerializedItem(owner, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `ItemDelFix Serialized ${Date.now()}-${Math.random()}`, category: 'Electronics', owner, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

async function makeBatchItem(owner, quantity, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `ItemDelFix Batch ${Date.now()}-${Math.random()}`, category: 'Electronics', owner,
    trackingType: 'Batch', quantity, purchaseCost: 100, length: 1, width: 1, height: 1, condition: 'Good', ...overrides,
  });
  return res.body.data;
}

async function makeAgent(commissionPercent) {
  const email = `agent${Date.now()}${Math.random()}@itemdelfix.com`.replace(/0\./, '');
  const res = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Agent', email, password: 'AgentPass123', commissionPercent });
  return res.body.data;
}

function createCombined(body) {
  return request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send(body);
}

const delItem = (id, reason = 'test delete') => request(app).delete(`/api/items/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason });
const delInvoice = (id, reason = 'test delete') => request(app).delete(`/api/invoices/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason });
const delProposal = (id, reason = 'test delete') => request(app).delete(`/api/sale-proposals/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason });

function blockingLabels(res) {
  return (res.body.details?.blocking || []).map((b) => b.label);
}

describe('Category 1 - Combined Invoice references without StockAllocation', () => {
  test('a Serialized item sold via a live Combined Invoice is blocked from deletion, even though it has no StockAllocation at all', async () => {
    const itemA = await makeSerializedItem(customerA);
    const itemB = await makeSerializedItem(customerB);
    const invoiceRes = await createCombined({ buyer: buyerId, items: [{ item: itemA._id, proposedPrice: 1000 }, { item: itemB._id, proposedPrice: 1000 }] });
    expect(invoiceRes.status).toBe(201);
    expect(await StockAllocation.countDocuments({ item: itemA._id })).toBe(0);

    const res = await delItem(itemA._id, 'still part of a live combined invoice, no stock allocation exists at all');
    expect(res.status).toBe(409);
    const labels = blockingLabels(res);
    expect(labels).toContain('sale proposal(s)');
    expect(labels).toContain('invoice(s)/quotation(s)');
    expect(await Item.findById(itemA._id)).toBeTruthy();
  });
});

describe('Category 2 - Multi-owner/group SaleProposal references', () => {
  test('a group SaleProposal referencing an item only via items[] blocks Item deletion, even with no Invoice at all', async () => {
    const item = await makeSerializedItem(customerA);
    await SaleProposal.create({
      proposalNumber: `SP-GROUPFIX-${Date.now()}`,
      owner: customerA,
      buyer: buyerId,
      items: [{ item: item._id, quantity: 1, proposedPrice: 1000, discountAmount: 0, gstPercent: 0, costSnapshot: { totalCost: 500 } }],
      status: 'Converted',
      createdBy: adminUserId,
    });

    const res = await delItem(item._id, 'referenced only via items[] of a standalone group proposal, no invoice exists');
    expect(res.status).toBe(409);
    expect(blockingLabels(res)).toContain('sale proposal(s)');
    expect(await Item.findById(item._id)).toBeTruthy();
  });
});

describe('Category 3 - Settlement and AgentCommission references for items beyond the first', () => {
  test('a Settlement referencing an item only via items[] (singular item field left unset) blocks Item deletion', async () => {
    const item1 = await makeSerializedItem(customerA);
    const item2 = await makeSerializedItem(customerA);
    const invoiceRes = await createCombined({ buyer: buyerId, items: [{ item: item1._id, proposedPrice: 1000 }, { item: item2._id, proposedPrice: 1000 }] });
    expect(invoiceRes.status).toBe(201);
    const proposalId = invoiceRes.body.data.saleProposals[0];

    const settlementRes = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
    expect(settlementRes.status).toBe(201);
    expect(settlementRes.body.data.item).toBeFalsy(); // group settlement - legacy singular field never set
    expect(settlementRes.body.data.items).toHaveLength(2);

    const res = await delItem(item2._id, 'referenced only via a group settlement items[] entry');
    expect(res.status).toBe(409);
    expect(blockingLabels(res)).toContain('settlement record(s)');
    expect(await Item.findById(item2._id)).toBeTruthy();
  });

  test('an AgentCommission referencing an item only via items[] (beyond the legacy singular first item) blocks Item deletion', async () => {
    const agent = await makeAgent(10);
    const item1 = await makeSerializedItem(customerA, { salesAgent: agent._id });
    const item2 = await makeSerializedItem(customerA, { salesAgent: agent._id });

    // Constructed directly, like Category 2's standalone group proposal -
    // AgentCommission.invoice/saleProposal are both required fields, but
    // deleteInvoice itself directly blocks on any AgentCommission still
    // referencing it (so the normal create-then-delete-invoice flow can
    // never reach "invoice gone, commission remains"). Fake ids here
    // simulate the one way this actually becomes reachable: the
    // commission's own originating Invoice/Proposal were themselves
    // already permanently deleted by some other, unrelated flow, which
    // isolates exactly the items[] check this test targets.
    const commission = await AgentCommission.create({
      agent: agent._id,
      item: item1._id, // legacy singular = first item in the group only
      items: [item1._id, item2._id],
      saleProposal: new mongoose.Types.ObjectId(),
      invoice: new mongoose.Types.ObjectId(),
      goodsValue: 2000,
      commissionPercent: 10,
      commissionAmount: 200,
    });
    expect(commission.items.map(String)).toEqual(expect.arrayContaining([String(item1._id), String(item2._id)]));

    const resItem1 = await delItem(item1._id, 'still referenced by the legacy singular field');
    expect(resItem1.status).toBe(409);
    expect(blockingLabels(resItem1)).toContain('agent commission record(s)');

    const resItem2 = await delItem(item2._id, 'referenced only via items[] beyond the first - previously invisible to this check');
    expect(resItem2.status).toBe(409);
    expect(blockingLabels(resItem2)).toContain('agent commission record(s)');
  });
});

describe('Category 4 - Full Combined Invoice -> SaleProposal deletion -> Item deletion chain', () => {
  test('deleting a Combined Invoice, then both owner Sale Proposals, then both Items, succeeds cleanly with zero leftover StockAllocation', async () => {
    const itemA = await makeBatchItem(customerA, 5);
    const itemB = await makeBatchItem(customerB, 8);
    const invoiceRes = await createCombined({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 500, quantity: 2 }, { item: itemB._id, proposedPrice: 300, quantity: 3 }],
    });
    expect(invoiceRes.status).toBe(201);
    const [proposalAId, proposalBId] = invoiceRes.body.data.saleProposals;

    const blockedItemDelete = await delItem(itemA._id, 'still live, must still be blocked');
    expect(blockedItemDelete.status).toBe(409);

    expect((await delInvoice(invoiceRes.body.data._id, 'resolve the combined invoice first')).status).toBe(200);
    expect((await delProposal(proposalAId, 'resolve owner A proposal')).status).toBe(200);
    expect((await delProposal(proposalBId, 'resolve owner B proposal')).status).toBe(200);

    const itemADelete = await delItem(itemA._id, 'now fully resolvable');
    const itemBDelete = await delItem(itemB._id, 'now fully resolvable');
    expect(itemADelete.status).toBe(200);
    expect(itemBDelete.status).toBe(200);
    expect(await Item.findById(itemA._id)).toBeNull();
    expect(await Item.findById(itemB._id)).toBeNull();
    expect(await StockAllocation.countDocuments({ item: { $in: [itemA._id, itemB._id] } })).toBe(0);
  });
});

describe('Category 5 - Stale Reversed allocation cleanup', () => {
  test('a stale, ownerless Reversed StockAllocation row no longer blocks Item deletion, and is permanently cleaned up by it', async () => {
    const item = await makeBatchItem(customerA, 5);
    await StockAllocation.create({
      allocationId: `ALLOC-STALEFIX-${Date.now()}`,
      item: item._id,
      saleProposal: new mongoose.Types.ObjectId(), // simulates a SaleProposal that was itself already permanently deleted, leaving this row behind
      batchId: 'FAKE-BATCH',
      quantity: 2,
      unitCost: 10,
      totalCost: 20,
      status: 'Reversed',
      reversedAt: new Date(),
      reversalReason: 'pre-existing stale historical record for this test',
    });
    expect(await StockAllocation.countDocuments({ item: item._id })).toBe(1);

    const res = await delItem(item._id, 'only a stale reversed allocation remains, nothing else references it');
    expect(res.status).toBe(200);
    expect(await Item.findById(item._id)).toBeNull();
    expect(await StockAllocation.countDocuments({ item: item._id })).toBe(0);
  });
});

describe('Category 6 - Active allocation blocking', () => {
  test('a genuinely Active StockAllocation blocks Item deletion outright, with no auto-reversal', async () => {
    const item = await makeBatchItem(customerA, 5);
    const proposalRes = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 500, quantity: 2 });
    expect(proposalRes.status).toBe(201);
    expect(await StockAllocation.countDocuments({ item: item._id, status: 'Active' })).toBe(1);

    const res = await delItem(item._id, 'has a genuinely active, undisturbed allocation');
    expect(res.status).toBe(409);
    expect(blockingLabels(res)).toContain('active stock allocation record(s)');

    // Never auto-reversed by Item deletion - exactly as it was before.
    expect(await StockAllocation.countDocuments({ item: item._id, status: 'Active' })).toBe(1);
    const itemAfter = await Item.findById(item._id);
    expect(itemAfter.quantity).toBe(3); // 5 - 2, never restored
    expect(itemAfter).toBeTruthy();
  });
});

describe('Category 7 - Transaction rollback and concurrent deletion safety', () => {
  test('an unsafe Refurbishment expense aborts the whole transaction - a stale Reversed allocation on the same item is NOT cleaned up when the delete fails', async () => {
    const item = await makeSerializedItem(customerA);
    await StockAllocation.create({
      allocationId: `ALLOC-ROLLBACKFIX-${Date.now()}`,
      item: item._id,
      saleProposal: new mongoose.Types.ObjectId(),
      batchId: 'FAKE',
      quantity: 1,
      unitCost: 10,
      totalCost: 10,
      status: 'Reversed',
      reversedAt: new Date(),
      reversalReason: 'test rollback',
    });
    await Expense.create({ item: item._id, category: 'Refurbishment', amount: 500, isSystemGenerated: true, dedupeKey: `sysgen-itemdelfix-${Date.now()}` });

    const res = await delItem(item._id, 'should be blocked by the unsafe refurbishment expense');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/refurbishment/i);

    // Nothing committed - proves the StockAllocation cleanup and the
    // Expense/Item mutations are all genuinely part of one transaction.
    expect(await Item.findById(item._id)).toBeTruthy();
    expect(await StockAllocation.countDocuments({ item: item._id })).toBe(1);
    expect(await AuditLog.findOne({ entityType: 'Item', entityId: item._id, action: 'DELETE' })).toBeNull();
  });

  test('concurrent delete requests for the same clean Item succeed exactly once, with exactly one audit record', async () => {
    const item = await makeSerializedItem(customerA);
    const [first, second] = await Promise.all([delItem(item._id, 'race attempt 1'), delItem(item._id, 'race attempt 2')]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 404]);
    expect(await Item.findById(item._id)).toBeNull();
    expect(await AuditLog.countDocuments({ entityType: 'Item', entityId: item._id, action: 'DELETE' })).toBe(1);
  });
});
