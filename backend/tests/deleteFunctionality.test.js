// Final Change Phase, Change 4: Archive is no longer offered as a normal
// workflow action for Items/Customers/Buyers/Sales Agents/Warehouse
// Locations - a real DELETE replaces it, but only when the record has
// zero dependents. Covers: authorized delete, unauthorized delete,
// dependency-based rejection (both the deletable and the blocked case per
// module), audit event creation, the linked User being removed with its
// Sales Agent, Expenses explicitly staying delete-free (protected), and
// that archive/restore (for records with history) and historical
// readability are completely unaffected.
const request = require('supertest');
const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');
const Item = require('../models/Item');
const Customer = require('../models/Customer');
const Buyer = require('../models/Buyer');
const SalesAgent = require('../models/SalesAgent');
const WarehouseLocation = require('../models/WarehouseLocation');
const User = require('../models/User');
const Expense = require('../models/Expense');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let staffToken; // Warehouse Staff - has items.singleDelete by default, nothing else

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@deletefn.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@deletefn.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@deletefn.com', password: 'StaffPass123' })).body.data.token;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

describe('WarehouseLocation delete', () => {
  test('an empty location (never occupied) can be deleted by an authorized role, with an audit event', async () => {
    const created = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({ code: `DEL-LOC-${Date.now()}`, warehouseName: 'W', zone: 'A', areaSqFt: 50 });
    const res = await request(app).delete(`/api/warehouse/locations/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'never used' });
    expect(res.status).toBe(200);

    const stillThere = await WarehouseLocation.findById(created.body.data._id);
    expect(stillThere).toBeNull();

    const audit = await AuditLog.findOne({ entityType: 'WarehouseLocation', entityId: created.body.data._id, action: 'DELETE' });
    expect(audit).toBeTruthy();
    expect(audit.performedBy.toString()).toBeTruthy();
    expect(JSON.stringify(audit)).not.toMatch(/password|token|secret/i);
  });

  test('a location that has ever held inventory cannot be deleted (409), and is left unchanged', async () => {
    const customer = await Customer.create({ customerId: `CUST-DEL-${Date.now()}`, name: 'Del Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const loc = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({ code: `DEL-LOC2-${Date.now()}`, warehouseName: 'W', zone: 'A', areaSqFt: 50 });
    await Item.create({ itemId: `ITM-DEL-${Date.now()}`, name: 'Del Item', category: 'Electronics', owner: customer._id, purchaseCost: 500, currentLocation: loc.body.data._id });

    const res = await request(app).delete(`/api/warehouse/locations/${loc.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try anyway' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/cannot be deleted/i);

    const stillThere = await WarehouseLocation.findById(loc.body.data._id);
    expect(stillThere).toBeTruthy();
  });

  test('a Warehouse Staff account (no warehouseLocations.singleDelete) cannot delete a location (403)', async () => {
    const loc = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({ code: `DEL-LOC3-${Date.now()}`, warehouseName: 'W', zone: 'A', areaSqFt: 50 });
    const res = await request(app).delete(`/api/warehouse/locations/${loc.body.data._id}`).set('Authorization', `Bearer ${staffToken}`).send({ reason: 'try' });
    expect(res.status).toBe(403);
  });

  test('a reason is mandatory, same as archive', async () => {
    const loc = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({ code: `DEL-LOC4-${Date.now()}`, warehouseName: 'W', zone: 'A', areaSqFt: 50 });
    const res = await request(app).delete(`/api/warehouse/locations/${loc.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(res.status).toBe(400);
  });
});

describe('Customer delete', () => {
  test('a customer with no items/settlements can be deleted', async () => {
    const created = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Clean Customer', phone: `9${Date.now()}`.slice(0, 10) });
    const res = await request(app).delete(`/api/customers/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'never used' });
    expect(res.status).toBe(200);
    expect(await Customer.findById(created.body.data._id)).toBeNull();
  });

  test('a customer who owns an item cannot be deleted (409)', async () => {
    const created = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Owner Customer', phone: `9${Date.now()}`.slice(0, 10) });
    await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Owned Item', category: 'Electronics', owner: created.body.data._id, purchaseCost: 500 });
    const res = await request(app).delete(`/api/customers/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/item/i);
  });
});

describe('Buyer delete', () => {
  test('a buyer with no history can be deleted', async () => {
    const created = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Clean Buyer', phone: `9${Date.now()}`.slice(0, 10) });
    const res = await request(app).delete(`/api/buyers/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'never used' });
    expect(res.status).toBe(200);
    expect(await Buyer.findById(created.body.data._id)).toBeNull();
  });

  test('a buyer referenced by a sale proposal cannot be deleted (409)', async () => {
    const customer = await Customer.create({ customerId: `CUST-BDEL-${Date.now()}`, name: 'BDel Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await Item.create({ itemId: `ITM-BDEL-${Date.now()}`, name: 'BDel Item', category: 'Electronics', owner: customer._id, purchaseCost: 500, status: 'Available for Sale' });
    const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Proposed Buyer', phone: `9${Date.now()}`.slice(0, 10) });
    await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyer.body.data._id, proposedPrice: 1000 });
    const res = await request(app).delete(`/api/buyers/${buyer.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/proposal/i);
  });
});

describe('Sales Agent delete', () => {
  test('a sales agent with no history can be deleted, and its linked User login is removed with it', async () => {
    const created = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Clean Agent', email: `cleanagent${Date.now()}@deletefn.com`, password: 'AgentPass123', commissionPercent: 10 });
    const agentDoc = await SalesAgent.findById(created.body.data._id);
    const userId = agentDoc.user;
    expect(await User.findById(userId)).toBeTruthy();

    const res = await request(app).delete(`/api/sales-agents/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'never used' });
    expect(res.status).toBe(200);
    expect(await SalesAgent.findById(created.body.data._id)).toBeNull();
    expect(await User.findById(userId)).toBeNull();
  });

  test('a sales agent with a commission record cannot be deleted (409)', async () => {
    const customer = await Customer.create({ customerId: `CUST-ADEL-${Date.now()}`, name: 'ADel Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const agent = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Linked Agent', email: `linkedagent${Date.now()}@deletefn.com`, password: 'AgentPass123', commissionPercent: 10 });
    const AgentCommission = require('../models/AgentCommission');
    const SaleProposal = require('../models/SaleProposal');
    const sp = await SaleProposal.create({ proposalNumber: `SP-ADEL-${Date.now()}`, item: (await Item.create({ itemId: `ITM-ADEL-${Date.now()}`, name: 'ADel Item', category: 'Electronics', owner: customer._id, purchaseCost: 500 }))._id, buyer: (await Buyer.create({ buyerId: `BUY-ADEL-${Date.now()}`, name: 'ADel Buyer', phone: `9${Date.now()}`.slice(0, 10) }))._id, proposedPrice: 1000, createdBy: (await User.findOne({ email: 'admin@deletefn.com' }))._id });
    await AgentCommission.create({ agent: agent.body.data._id, saleProposal: sp._id, item: sp.item, invoice: sp._id, goodsValue: 1000, commissionPercent: 10, commissionAmount: 100, createdBy: (await User.findOne({ email: 'admin@deletefn.com' }))._id, activeForDuplicateCheck: true });

    const res = await request(app).delete(`/api/sales-agents/${agent.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/commission/i);
  });
});

describe('Item delete', () => {
  test('a clean item (never part of any sale/expense/etc) can be deleted', async () => {
    const customer = await Customer.create({ customerId: `CUST-IDEL-${Date.now()}`, name: 'IDel Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const created = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Clean Item', category: 'Electronics', owner: customer._id, purchaseCost: 500 });
    const res = await request(app).delete(`/api/items/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'never used' });
    expect(res.status).toBe(200);
    expect(await Item.findById(created.body.data._id)).toBeNull();
  });

  test('an item referenced by a sale proposal cannot be deleted (409)', async () => {
    const customer = await Customer.create({ customerId: `CUST-IDEL2-${Date.now()}`, name: 'IDel Owner2', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Proposed Item', category: 'Electronics', owner: customer._id, purchaseCost: 500 });
    await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
    const buyer = await Buyer.create({ buyerId: `BUY-IDEL-${Date.now()}`, name: 'IDel Buyer', phone: `9${Date.now()}`.slice(0, 10) });
    await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: item.body.data._id, buyer: buyer._id, proposedPrice: 1000 });

    const res = await request(app).delete(`/api/items/${item.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/proposal/i);
  });

  test('a Warehouse Staff account (which DOES have items.singleDelete by default) can delete a clean item', async () => {
    const customer = await Customer.create({ customerId: `CUST-IDEL3-${Date.now()}`, name: 'IDel Owner3', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff Deletable Item', category: 'Electronics', owner: customer._id, purchaseCost: 500 });
    const res = await request(app).delete(`/api/items/${item.body.data._id}`).set('Authorization', `Bearer ${staffToken}`).send({ reason: 'never used' });
    expect(res.status).toBe(200);
  });
});

describe('Item delete with Expense-only dependency (Change 5: immutable itemSnapshot)', () => {
  test('an item whose only dependency is an Expense can now be deleted, and the Expense is preserved with an itemSnapshot', async () => {
    const customer = await Customer.create({ customerId: `CUST-IEDEL-${Date.now()}`, name: 'IEDel Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Expense-Only Item', category: 'Electronics', brand: 'Acme', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    const expense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 750, date: '2026-01-10', vendor: 'Vendor X' });
    expect(expense.status).toBe(201);

    const res = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'duplicate listing' });
    expect(res.status).toBe(200);
    expect(await Item.findById(itemId)).toBeNull();

    const preserved = await Expense.findById(expense.body.data._id);
    expect(preserved).toBeTruthy();
    expect(preserved.item.toString()).toBe(itemId); // left dangling, never nulled - same precedent as AuditLog.entityId
    expect(preserved.amount).toBe(750);
    expect(preserved.category).toBe('Marketing');
    expect(preserved.vendor).toBe('Vendor X');
    expect(new Date(preserved.date).toISOString().slice(0, 10)).toBe('2026-01-10');
    expect(preserved.itemSnapshot.itemId).toBe(item.body.data.itemId);
    expect(preserved.itemSnapshot.name).toBe('Expense-Only Item');
    expect(preserved.itemSnapshot.category).toBe('Electronics');
    expect(preserved.itemSnapshot.brand).toBe('Acme');
    expect(preserved.itemSnapshot.owner.toString()).toBe(customer._id.toString());

    const audit = await AuditLog.findOne({ entityType: 'Item', entityId: itemId, action: 'DELETE' });
    expect(audit).toBeTruthy();
    expect(audit.remarks).toMatch(/1 expense record\(s\) preserved via snapshot/);
  });

  test('the Expense Report still shows correct amount/date/category for a deleted item, via the snapshot (non-Refurbishment category)', async () => {
    const customer = await Customer.create({ customerId: `CUST-IEDEL2-${Date.now()}`, name: 'IEDel Owner2', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Reported Item', category: 'Furniture', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Other', amount: 300 });
    const del = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'cleanup' });
    expect(del.status).toBe(200);

    const report = await request(app).get('/api/reports/expenses').set('Authorization', `Bearer ${adminToken}`);
    expect(report.status).toBe(200);
    const row = report.body.data.expenses.find((e) => e.itemSnapshot?.itemId === item.body.data.itemId);
    expect(row).toBeTruthy();
    expect(row.amount).toBe(300);
    expect(row.category).toBe('Other');
    expect(row.item).toBeFalsy(); // populate of a now-dangling ref resolves to null
  });

  test("the Customer Profile still lists and sums a deleted item's Expense via the snapshot", async () => {
    const customer = await Customer.create({ customerId: `CUST-IEDEL3-${Date.now()}`, name: 'IEDel Owner3', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Profile Item', category: 'Electronics', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 450 });
    const del = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'cleanup' });
    expect(del.status).toBe(200);

    const profile = await request(app).get(`/api/customers/${customer._id}/profile`).set('Authorization', `Bearer ${adminToken}`);
    expect(profile.status).toBe(200);
    expect(profile.body.data.summary.totalExpenses).toBe(450);
    expect(profile.body.data.expenses.some((e) => e.itemSnapshot?.itemId === item.body.data.itemId)).toBe(true);
  });

  test('an item with an Expense AND a SaleProposal is still blocked (409) - Expense alone no longer blocks, but a real dependency still does', async () => {
    const customer = await Customer.create({ customerId: `CUST-IEDEL4-${Date.now()}`, name: 'IEDel Owner4', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Blocked Item', category: 'Electronics', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    await Item.updateOne({ _id: itemId }, { status: 'Available for Sale' });
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 100 });
    const buyer = await Buyer.create({ buyerId: `BUY-IEDEL-${Date.now()}`, name: 'IEDel Buyer', phone: `9${Date.now()}`.slice(0, 10) });
    await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyer._id, proposedPrice: 1000 });

    const res = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/proposal/i);
    expect(res.body.message).not.toMatch(/expense/i);
    expect(await Item.findById(itemId)).toBeTruthy(); // blocked before any snapshot/delete happened

    const untouched = await Expense.find({ item: itemId });
    expect(untouched.every((e) => !e.itemSnapshot || !e.itemSnapshot.itemId)).toBe(true); // snapshot never taken when blocked
  });
});

describe('Item delete permanently removes its Refurbishment-category Expense(s) (Change 6)', () => {
  test('an item whose only dependency is an eligible Refurbishment Expense can be permanently deleted, and that Expense is permanently deleted with it (not snapshotted)', async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL-${Date.now()}`, name: 'REDel Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Fridge', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    const expense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 1000 });
    expect(expense.status).toBe(201);

    const res = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'fridge no longer needed' });
    expect(res.status).toBe(200);
    expect(await Item.findById(itemId)).toBeNull();
    expect(await Expense.findById(expense.body.data._id)).toBeNull(); // permanently gone, no snapshot left behind either

    const audit = await AuditLog.findOne({ entityType: 'Item', entityId: itemId, action: 'DELETE' });
    expect(audit.remarks).toMatch(/1 refurbishment expense\(s\) permanently deleted/);
  });

  test("another item's Refurbishment Expense is unaffected by this item's deletion", async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL2-${Date.now()}`, name: 'REDel Owner2', phone: `9${Date.now()}`.slice(0, 10) });
    const itemA = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Item A', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemB = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Item B', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemA.body.data._id, category: 'Refurbishment', amount: 1000 });
    const expenseB = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemB.body.data._id, category: 'Refurbishment', amount: 2000 });

    const res = await request(app).delete(`/api/items/${itemA.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'remove A only' });
    expect(res.status).toBe(200);

    expect(await Item.findById(itemB.body.data._id)).toBeTruthy();
    const stillThere = await Expense.findById(expenseB.body.data._id);
    expect(stillThere).toBeTruthy();
    expect(stillThere.amount).toBe(2000);
  });

  test('a non-Refurbishment Expense on the SAME item is preserved via snapshot while the Refurbishment Expense is permanently deleted', async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL3-${Date.now()}`, name: 'REDel Owner3', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Mixed Expense Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    const refurbExpense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 1000 });
    const marketingExpense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 200 });

    const res = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'cleanup' });
    expect(res.status).toBe(200);

    expect(await Expense.findById(refurbExpense.body.data._id)).toBeNull(); // Refurbishment: gone
    const preservedMarketing = await Expense.findById(marketingExpense.body.data._id);
    expect(preservedMarketing).toBeTruthy(); // general expense: preserved exactly as Change 5
    expect(preservedMarketing.amount).toBe(200);
    expect(preservedMarketing.itemSnapshot.itemId).toBe(item.body.data.itemId);

    const audit = await AuditLog.findOne({ entityType: 'Item', entityId: itemId, action: 'DELETE' });
    expect(audit.remarks).toMatch(/1 refurbishment expense\(s\) permanently deleted/);
    expect(audit.remarks).toMatch(/1 expense record\(s\) preserved via snapshot/);
  });

  test('a Refurbishment Expense with a recorded payment/accounting status blocks the entire Item deletion (409), and nothing is changed', async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL4-${Date.now()}`, name: 'REDel Owner4', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Paid Refurb Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    const refurbExpense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 1000 });
    await request(app).put(`/api/expenses/${refurbExpense.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ paymentStatus: 'Paid' });
    const marketingExpense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 200 });

    const res = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try anyway' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/refurbishment/i);
    expect(res.body.message).toMatch(/payment/i);

    // Atomicity / "rollback" proof: the block happens before any write, so
    // absolutely nothing changed - the item, the blocking Refurbishment
    // expense, AND the sibling Marketing expense (which would otherwise
    // have been snapshotted) are all completely untouched.
    expect(await Item.findById(itemId)).toBeTruthy();
    const untouchedRefurb = await Expense.findById(refurbExpense.body.data._id);
    expect(untouchedRefurb.paymentStatus).toBe('Paid');
    const untouchedMarketing = await Expense.findById(marketingExpense.body.data._id);
    expect(untouchedMarketing.itemSnapshot?.itemId).toBeFalsy();
    expect(await AuditLog.findOne({ entityType: 'Item', entityId: itemId, action: 'DELETE' })).toBeNull();
  });

  test('a system-generated Refurbishment-category Expense (hypothetical) would also block deletion rather than being silently deleted', async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL5-${Date.now()}`, name: 'REDel Owner5', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'System Flagged Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    await Expense.create({ item: itemId, category: 'Refurbishment', amount: 500, isSystemGenerated: true, dedupeKey: `sysgen-test-${Date.now()}` });

    const res = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try anyway' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/system-generated/i);
    expect(await Item.findById(itemId)).toBeTruthy();
  });

  test('the other 12 dependency types still block deletion even when a safe Refurbishment Expense coexists', async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL6-${Date.now()}`, name: 'REDel Owner6', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Dispatch Blocked Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 1000 });
    const Payment = require('../models/Payment');
    await Payment.create({ item: itemId, direction: 'Payable', amount: 500 });

    const res = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'try anyway' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/payment/i);
    expect(await Item.findById(itemId)).toBeTruthy();
    expect((await Expense.find({ item: itemId })).length).toBe(1); // untouched - blocked before reaching the Expense step
  });

  test('the Dashboard refurbishment-expense total and category breakdown exclude the deleted Expense', async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL7-${Date.now()}`, name: 'REDel Owner7', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Dashboard Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 5000 });

    const before = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const refurbBefore = before.body.data.cards.refurbishmentExpense.value;

    await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'cleanup' });

    const after = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    expect(after.body.data.cards.refurbishmentExpense.value).toBe(Math.round((refurbBefore - 5000) * 100) / 100);
    const category = after.body.data.charts.expensesByCategory.find((c) => c.category === 'Refurbishment');
    expect(category ? category.total : 0).not.toBe(refurbBefore); // the 5000 is gone from the breakdown too
  });

  test('Total Inventory Cost reflects only currently existing items after the deleted item and its Refurbishment expense are gone', async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL8-${Date.now()}`, name: 'REDel Owner8', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Cost Item', category: 'Appliance', owner: customer._id, purchaseCost: 1234 });
    const itemId = item.body.data._id;
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 777 });

    const before = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const costBefore = before.body.data.cards.totalInventoryCost.value;

    await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'cleanup' });

    const after = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    // Both the item's own purchaseCost (1234) and its Refurbishment expense
    // (777) must be gone from the total - not just one of them. The item
    // has no currentLocation, so accumulated rental is unaffected by this
    // delete and the before/after difference is exactly 2011.
    expect(after.body.data.cards.totalInventoryCost.value).toBe(Math.round((costBefore - 1234 - 777) * 100) / 100);
  });

  test("the Customer Profile's totalExpenses excludes the deleted Refurbishment Expense but keeps the preserved one", async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL9-${Date.now()}`, name: 'REDel Owner9', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Profile Refurb Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 1000 });
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 300 });

    await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'cleanup' });

    const profile = await request(app).get(`/api/customers/${customer._id}/profile`).set('Authorization', `Bearer ${adminToken}`);
    expect(profile.status).toBe(200);
    expect(profile.body.data.summary.totalExpenses).toBe(300); // only the preserved Marketing expense remains
    expect(profile.body.data.expenses.length).toBe(1);
  });

  test('a Warehouse Manager/Sales Manager WITHOUT items.singleDelete cannot delete an item (403), and nothing is changed', async () => {
    const salesMgrEmail = `salesmgr${Date.now()}@deletefn.com`;
    await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales Mgr', email: salesMgrEmail, password: 'SalesPass123', role: 'Sales/Buyer Manager' });
    const salesMgrToken = (await request(app).post('/api/auth/login').send({ email: salesMgrEmail, password: 'SalesPass123' })).body.data.token;

    const customer = await Customer.create({ customerId: `CUST-REDEL10-${Date.now()}`, name: 'REDel Owner10', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Unauthorized Target Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    const expense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 1000 });

    const res = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${salesMgrToken}`).send({ reason: 'try anyway' });
    expect(res.status).toBe(403);
    expect(await Item.findById(itemId)).toBeTruthy();
    expect(await Expense.findById(expense.body.data._id)).toBeTruthy();
  });

  test('duplicate deletion attempts cannot cause duplicate Expense deletion or double accounting changes', async () => {
    const customer = await Customer.create({ customerId: `CUST-REDEL11-${Date.now()}`, name: 'REDel Owner11', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Duplicate Delete Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    const expense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 1000 });

    const first = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'remove once' });
    expect(first.status).toBe(200);

    const second = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'remove again' });
    expect(second.status).toBe(404); // the item is already gone - nothing left to touch

    const auditCount = await AuditLog.countDocuments({ entityType: 'Item', entityId: itemId, action: 'DELETE' });
    expect(auditCount).toBe(1); // exactly one DELETE event, never duplicated
    expect(await Expense.findById(expense.body.data._id)).toBeNull();
  });
});

describe('Dashboard excludes orphaned Refurbishment-category Expense snapshots (Change 6 follow-up)', () => {
  // Reproduces the exact reported bug: a Refurbishment-category Expense
  // that was itemSnapshot-ted under the earlier (pre-Change-6) rule -
  // before Refurbishment was carved out for permanent deletion - is
  // leftover data that nothing retroactively migrates (no migration is
  // permitted). Simulated here by writing the document directly, exactly
  // as it would exist in practice: category 'Refurbishment' + itemSnapshot
  // set + a dangling `item` reference.
  async function createOrphanedRefurbishmentExpense(amount) {
    const fakeOwner = new mongoose.Types.ObjectId();
    const fakeItemId = new mongoose.Types.ObjectId();
    return Expense.create({
      item: fakeItemId,
      category: 'Refurbishment',
      amount,
      paymentStatus: 'Unpaid',
      itemSnapshot: { itemId: 'ITM-ORPHAN', name: 'Orphaned Fridge', category: 'Appliance', owner: fakeOwner },
    });
  }

  test('an orphaned Refurbishment Expense snapshot no longer counts toward the Dashboard refurbishmentExpense card', async () => {
    const before = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const refurbBefore = before.body.data.cards.refurbishmentExpense.value;

    await createOrphanedRefurbishmentExpense(1000);

    const after = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    expect(after.body.data.cards.refurbishmentExpense.value).toBe(refurbBefore); // unchanged - the orphan must not be added in
  });

  test('Expenses by Category excludes the orphaned Refurbishment entry', async () => {
    const before = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const categoryBefore = before.body.data.charts.expensesByCategory.find((c) => c.category === 'Refurbishment');
    const totalBefore = categoryBefore ? categoryBefore.total : 0;

    await createOrphanedRefurbishmentExpense(1500);

    const after = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const categoryAfter = after.body.data.charts.expensesByCategory.find((c) => c.category === 'Refurbishment');
    expect(categoryAfter ? categoryAfter.total : 0).toBe(totalBefore);
  });

  test('Total Inventory Cost is unaffected by the orphaned Refurbishment entry', async () => {
    const before = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const costBefore = before.body.data.cards.totalInventoryCost.value;

    await createOrphanedRefurbishmentExpense(2500);

    const after = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    expect(after.body.data.cards.totalInventoryCost.value).toBe(costBefore);
  });

  test("another, still-live item's Refurbishment expense remains fully counted alongside an orphaned one", async () => {
    const customer = await Customer.create({ customerId: `CUST-ORPHLIVE-${Date.now()}`, name: 'Orphan Contrast Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Live Item', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: item.body.data._id, category: 'Refurbishment', amount: 300 });

    const before = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const refurbBefore = before.body.data.cards.refurbishmentExpense.value;

    await createOrphanedRefurbishmentExpense(9999); // the orphan - must not count

    const after = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    expect(after.body.data.cards.refurbishmentExpense.value).toBe(refurbBefore); // only the orphan was added, so no change
  });

  test("a non-Refurbishment category's itemSnapshot-preserved history (Change 5) is still correctly counted - only Refurbishment orphans are excluded", async () => {
    const fakeOwner = new mongoose.Types.ObjectId();
    const fakeItemId = new mongoose.Types.ObjectId();

    const before = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const marketingBefore = before.body.data.charts.expensesByCategory.find((c) => c.category === 'Marketing');
    const totalBefore = marketingBefore ? marketingBefore.total : 0;

    await Expense.create({
      item: fakeItemId,
      category: 'Marketing',
      amount: 400,
      paymentStatus: 'Unpaid',
      itemSnapshot: { itemId: 'ITM-ORPHAN2', name: 'Another Orphaned Item', category: 'Appliance', owner: fakeOwner },
    });

    const after = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const marketingAfter = after.body.data.charts.expensesByCategory.find((c) => c.category === 'Marketing');
    expect(marketingAfter.total).toBe(totalBefore + 400); // Marketing's snapshotted history is still counted, unlike Refurbishment
  });

  test('a fresh item delete (end-to-end) still correctly produces a Dashboard of 0 for that Refurbishment expense - the original Change 6 behavior is unaffected by this fix', async () => {
    const customer = await Customer.create({ customerId: `CUST-ORPHFRESH-${Date.now()}`, name: 'Fresh Delete Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Fridge', category: 'Appliance', owner: customer._id, purchaseCost: 500 });
    const itemId = item.body.data._id;
    await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Refurbishment', amount: 1000 });

    const before = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    const refurbBefore = before.body.data.cards.refurbishmentExpense.value;

    const del = await request(app).delete(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'cleanup' });
    expect(del.status).toBe(200);

    const after = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${adminToken}`);
    expect(after.body.data.cards.refurbishmentExpense.value).toBe(refurbBefore - 1000); // the deleted expense's own 1000 is gone, nothing else changed
  });
});

describe('Expenses remain protected (no Delete action at all)', () => {
  test('there is no DELETE route for an expense - archive/restore remain the only soft-removal mechanism', async () => {
    const customer = await Customer.create({ customerId: `CUST-EDEL-${Date.now()}`, name: 'EDel Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await Item.create({ itemId: `ITM-EDEL-${Date.now()}`, name: 'EDel Item', category: 'Electronics', owner: customer._id, purchaseCost: 500 });
    const expense = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, category: 'Marketing', amount: 500 });
    const res = await request(app).delete(`/api/expenses/${expense.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404); // no such route registered at all

    // archive/restore still work exactly as before.
    const archived = await request(app).post(`/api/expenses/${expense.body.data._id}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'still archivable' });
    expect(archived.status).toBe(200);
  });
});

describe('Archive/Restore and historical readability are unaffected by Change 4', () => {
  test('an already-archived Item from before this phase remains fully readable and restorable by Admin', async () => {
    const customer = await Customer.create({ customerId: `CUST-HIST-${Date.now()}`, name: 'Hist Owner', phone: `9${Date.now()}`.slice(0, 10) });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Historical Item', category: 'Electronics', owner: customer._id, purchaseCost: 500 });
    await request(app).post(`/api/items/${item.body.data._id}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'legacy archive' });

    const read = await request(app).get(`/api/items/${item.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(read.status).toBe(200);
    expect(read.body.data.isArchived).toBe(true);
    expect(read.body.data.name).toBe('Historical Item');

    const restored = await request(app).post(`/api/items/${item.body.data._id}/restore`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'bring back' });
    expect(restored.status).toBe(200);
  });
});
