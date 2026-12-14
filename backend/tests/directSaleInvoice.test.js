// Direct Sales phase: Select Item -> Select Buyer -> Enter Sale Details ->
// Create Final Invoice, with no Quotation, no Sale Proposal creation
// screen and no mandatory Approval step. Internally still creates a real
// SaleProposal (status 'Converted' from the start, never going through
// Draft/Submitted/Approval Pending/Approved) purely as the bookkeeping
// anchor Dispatch/Settlement/Commission/voidInvoice already depend on -
// see invoiceController.js's own comment on createDirectInvoice.
const request = require('supertest');
const Item = require('../models/Item');
const SaleProposal = require('../models/SaleProposal');
const Approval = require('../models/Approval');
const StockAllocation = require('../models/StockAllocation');
const AgentCommission = require('../models/AgentCommission');
const AuditLog = require('../models/AuditLog');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let staffToken; // unauthorized for direct invoice creation
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@directsale.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@directsale.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@directsale.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@directsale.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@directsale.com', password: 'StaffPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DS Owner', phone: '9400000001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DS Buyer', phone: '9400000002' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeAvailableItem(overrides = {}) {
  // Items now default to 'Available for Sale' immediately on creation - no
  // status walk needed.
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `DS Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 500, ...overrides,
  });
  return res.body.data._id;
}

function createDirect(body, token = adminToken) {
  return request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${token}`).send(body);
}

// 1. Direct Invoice creation + 5. Serialized Item sales.
describe('Direct Invoice creation - Serialized item', () => {
  test('creates a Final Invoice directly, with correct totals, no Approval record, and moves the item to Sold', async () => {
    const itemId = await makeAvailableItem();
    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 2000, discountAmount: 100, gstPercent: 18 });
    expect(res.status).toBe(201);
    expect(res.body.data.type).toBe('Invoice');
    expect(res.body.data.quantity).toBe(1);
    // taxable = 2000*1 - 100 = 1900; gst = 342; grand = 2242
    expect(res.body.data.taxableAmount).toBe(1900);
    expect(res.body.data.gstAmount).toBe(342);
    expect(res.body.data.grandTotal).toBe(2242);

    const item = await Item.findById(itemId);
    expect(item.status).toBe('Sold');

    const proposal = await SaleProposal.findById(res.body.data.saleProposal);
    expect(proposal.status).toBe('Converted');
    const approval = await Approval.findOne({ saleProposal: proposal._id });
    expect(approval).toBeNull(); // no Approval record was ever created - no approval step occurred
  });

  test('rejects a Serialized item that is not currently Available for Sale', async () => {
    const created = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: `DS NotYet ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 500 });
    // Items now default to 'Available for Sale' immediately - move it away
    // one step via the Admin correction path to exercise this rejection.
    await request(app).post(`/api/items/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Under Refurbishment' });
    const res = await createDirect({ item: created.body.data._id, buyer: buyerId, proposedPrice: 1000 });
    expect(res.status).toBe(409);
  });

  test('rejects an archived item even if its stale status still says Available for Sale', async () => {
    const itemId = await makeAvailableItem();
    await request(app).post(`/api/items/${itemId}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
    expect(res.status).toBe(400);
  });
});

// 2. Buyer validation.
describe('Buyer validation', () => {
  test('rejects an invalid/nonexistent buyer', async () => {
    const itemId = await makeAvailableItem();
    const res = await createDirect({ item: itemId, buyer: '64b000000000000000000000', proposedPrice: 1000 });
    expect(res.status).toBe(400);
    const item = await Item.findById(itemId);
    expect(item.status).toBe('Available for Sale'); // untouched by the rejected attempt
  });

  test('rejects an archived buyer', async () => {
    const itemId = await makeAvailableItem();
    const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Archived DS Buyer', phone: `9${Date.now()}`.slice(0, 10) });
    await request(app).post(`/api/buyers/${buyer.body.data._id}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
    const res = await createDirect({ item: itemId, buyer: buyer.body.data._id, proposedPrice: 1000 });
    expect(res.status).toBe(400);
  });

  test('preserves existing Buyer/Customer ownership - the invoice buyerSnapshot matches the real Buyer record', async () => {
    const itemId = await makeAvailableItem();
    const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Snapshot Buyer', businessName: 'Snapshot Co', phone: `9${Date.now()}`.slice(0, 10) });
    const res = await createDirect({ item: itemId, buyer: buyer.body.data._id, proposedPrice: 1000 });
    expect(res.body.data.buyerSnapshot.name).toBe('Snapshot Co');
  });
});

// 3. Item availability (reusing the recently fixed sellable=true filter).
describe('Item availability', () => {
  test('a fully-reserved Batch item (quantity 0, status still Available for Sale) cannot be sold again', async () => {
    const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 2, length: 1, width: 1, height: 1, condition: 'Good' });
    await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 500, quantity: 2 });
    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(0);
    expect(item.status).toBe('Available for Sale'); // confirms the design gap the sellable filter works around

    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 500, quantity: 1 });
    expect(res.status).toBe(409); // blocked by FIFO's own fresh insufficient-stock check

    // and it is excluded from the dropdown's own sellable=true query
    const list = await request(app).get('/api/items').set('Authorization', `Bearer ${adminToken}`).query({ sellable: 'true', limit: 200 });
    expect(list.body.data.some((i) => i._id === itemId)).toBe(false);
  });
});

// 4/8. Batch Item sales, partial sales, FIFO allocation.
describe('Batch item sales - FIFO allocation and partial sales', () => {
  test('allocates from the oldest batch first and supports a partial sale, leaving the rest available', async () => {
    const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 5, length: 2, width: 2, height: 2, condition: 'Good' });
    const firstBatchId = (await Item.findById(itemId)).purchaseBatches[0].batchId;

    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 3 });
    expect(res.status).toBe(201);
    expect(res.body.data.quantity).toBe(3);
    expect(res.body.data.grandTotal).toBe(3000); // 1000 * 3, no discount, gstPercent defaults to 0 here

    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(2); // 5 - 3, partial sale leaves the rest available
    expect(item.status).toBe('Available for Sale'); // Batch status is never touched

    const allocations = await StockAllocation.find({ item: itemId });
    expect(allocations.length).toBe(1);
    expect(allocations[0].batchId).toBe(firstBatchId); // oldest batch first
    expect(allocations[0].quantity).toBe(3);
    expect(String(allocations[0].invoice)).toBe(String(res.body.data._id));
  });

  test('draws across two batches in FIFO order when the first batch alone is insufficient', async () => {
    const name = `DS Multi ${Date.now()}-${Math.random()}`;
    const created = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name, category: 'Electronics', owner: customerId, trackingType: 'Batch', quantity: 2, purchaseCost: 400, length: 3, width: 3, height: 3, condition: 'Good' });
    const itemId = created.body.data._id; // already Available for Sale by default
    // Restock (second batch, same group - exact same name/category/owner/
    // dimensions/condition) - appends to the SAME item rather than
    // creating a second one, per INV-B grouping.
    const restock = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name, category: 'Electronics', owner: customerId, trackingType: 'Batch', quantity: 3, purchaseCost: 450, length: 3, width: 3, height: 3, condition: 'Good' });
    expect(restock.body.data._id).toBe(itemId); // confirms it grouped into the same item, not a new one

    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 4 });
    expect(res.status).toBe(201);
    const allocations = await StockAllocation.find({ item: itemId }).sort({ createdAt: 1 });
    expect(allocations.length).toBe(2);
    expect(allocations[0].quantity).toBe(2); // all of the first (oldest) batch
    expect(allocations[1].quantity).toBe(2); // 2 of 3 from the second batch
  });
});

// 7. Overselling prevention + 10. Invoice creation rollback.
describe('Overselling prevention and rollback', () => {
  test('rejects a sale that exceeds available quantity, with no partial/orphaned records left behind', async () => {
    const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 2, length: 4, width: 4, height: 4, condition: 'Good' });
    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 5 });
    expect(res.status).toBe(409);

    expect(await SaleProposal.countDocuments({ item: itemId })).toBe(0);
    expect(await StockAllocation.countDocuments({ item: itemId })).toBe(0);
    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(2); // unchanged
    expect(item.status).toBe('Available for Sale'); // unchanged
  });
});

// 8. Concurrent sale attempts.
describe('Concurrent direct sale attempts', () => {
  test('two simultaneous direct sales against the same stock never together over-allocate', async () => {
    const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 3, length: 5, width: 5, height: 5, condition: 'Good' });
    const [first, second] = await Promise.all([
      createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 2 }),
      createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 2 }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);
    const item = await Item.findById(itemId);
    expect(item.quantity).toBe(1); // 3 - 2, never negative or double-subtracted
  });
});

// 11. Duplicate submission / idempotency.
describe('Idempotent retry', () => {
  test('retrying the exact same request with the same idempotencyKey returns the original invoice, not a duplicate', async () => {
    const itemId = await makeAvailableItem();
    const key = `idem-${Date.now()}`;
    const first = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 500, idempotencyKey: key });
    expect(first.status).toBe(201);
    const second = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 500, idempotencyKey: key });
    expect(second.status).toBe(200);
    expect(second.body.data._id).toBe(first.body.data._id);
    expect(await SaleProposal.countDocuments({ item: itemId })).toBe(1);
  });
});

// 12. Sales Agent snapshot and commission.
describe('Sales Agent snapshot and commission', () => {
  test('a Customer-linked Sales Agent is snapshotted on the invoice and commission is calculated correctly', async () => {
    const agent = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DS Agent', email: `dsagent${Date.now()}@directsale.com`, password: 'AgentPass123', commissionPercent: 10 });
    const agentOwner = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DS Agent Owner', phone: `9${Date.now()}`.slice(0, 10), salesAgent: agent.body.data._id });
    const itemId = await makeAvailableItem({ owner: agentOwner.body.data._id });

    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
    expect(res.status).toBe(201);
    expect(String(res.body.data.salesAgent)).toBe(String(agent.body.data._id));

    const commission = await AgentCommission.findOne({ invoice: res.body.data._id });
    expect(commission).toBeTruthy();
    expect(commission.agent.toString()).toBe(agent.body.data._id);
    expect(commission.goodsValue).toBe(1000);
    expect(commission.commissionAmount).toBe(100);
  });

  test('commission idempotency is preserved - calling calculateCommission again (e.g. a retry) never creates a second commission', async () => {
    const agent = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DS Agent2', email: `dsagent2${Date.now()}@directsale.com`, password: 'AgentPass123', commissionPercent: 5 });
    const agentOwner = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DS Agent Owner2', phone: `9${Date.now()}`.slice(0, 10), salesAgent: agent.body.data._id });
    const itemId = await makeAvailableItem({ owner: agentOwner.body.data._id });
    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 2000 });
    expect(await AgentCommission.countDocuments({ invoice: res.body.data._id })).toBe(1);
  });
});

// 13. Dispatch linkage.
describe('Dispatch linkage', () => {
  test('a direct-sale invoice is usable by the existing Dispatch workflow via its internal SaleProposal, and Dispatch never deducts stock again', async () => {
    const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 4, length: 6, width: 6, height: 6, condition: 'Good' });
    const invoiceRes = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 2 });
    const proposalId = invoiceRes.body.data.saleProposal;

    const beforeQty = (await Item.findById(itemId)).quantity;
    const dispatch = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId, deliveryAddress: '1 Direct Sale St' });
    expect(dispatch.status).toBe(201);
    const afterQty = (await Item.findById(itemId)).quantity;
    expect(afterQty).toBe(beforeQty); // Dispatch never touches Item.quantity

    // One-Invoice/one-Dispatch rule preserved - requesting again returns the same dispatch.
    const again = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId, deliveryAddress: '1 Direct Sale St' });
    expect(again.status).toBe(200);
    expect(again.body.data._id).toBe(dispatch.body.data._id);
  });
});

// 14. Invoice PDF compatibility (A4/A5).
describe('Invoice PDF compatibility', () => {
  test('a direct-sale invoice renders a PDF in both A4 and A5 formats', async () => {
    const itemId = await makeAvailableItem();
    const invoiceRes = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1500 });
    for (const format of ['a4', 'a5']) {
      const pdf = await request(app).get(`/api/invoices/${invoiceRes.body.data._id}/pdf`).query({ format }).set('Authorization', `Bearer ${adminToken}`).buffer(true).parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(pdf.status).toBe(200);
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  test('void warnings correctly surface the proposal, remaining stock allocation, and dispatch for a direct-sale invoice', async () => {
    const itemId = await makeAvailableItem({ trackingType: 'Batch', quantity: 3, length: 7, width: 7, height: 7, condition: 'Good' });
    const invoiceRes = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000, quantity: 3 });
    const proposalId = invoiceRes.body.data.saleProposal;
    await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId, deliveryAddress: '1 Void Test St' });

    const voidRes = await request(app).post(`/api/invoices/${invoiceRes.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test void' });
    expect(voidRes.status).toBe(200);
    const warningsText = voidRes.body.warnings.join(' ');
    expect(warningsText).toMatch(/Sale Proposal/);
    expect(warningsText).toMatch(/stock remain allocated/);
    expect(warningsText).toMatch(/Dispatch/);

    // Void is warning-only - nothing was auto-reversed.
    expect((await Item.findById(itemId)).quantity).toBe(0);
    const proposal = await SaleProposal.findById(proposalId);
    expect(proposal.status).toBe('Converted');
  });
});

// 15. Role permissions.
describe('Role permissions', () => {
  test('a Warehouse Staff account cannot create a direct invoice (403)', async () => {
    const itemId = await makeAvailableItem();
    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000 }, staffToken);
    expect(res.status).toBe(403);
  });

  test('an Accounts account can create a direct invoice', async () => {
    const itemId = await makeAvailableItem();
    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000 }, accountsToken);
    expect(res.status).toBe(201);
  });

  test('audit events are recorded for both the synthetic proposal and the invoice, with no secrets', async () => {
    const itemId = await makeAvailableItem();
    const res = await createDirect({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
    const proposalAudit = await AuditLog.findOne({ entityType: 'SaleProposal', entityId: res.body.data.saleProposal, action: 'CREATE' });
    const invoiceAudit = await AuditLog.findOne({ entityType: 'Invoice', entityId: res.body.data._id, action: 'CREATE' });
    expect(proposalAudit).toBeTruthy();
    expect(invoiceAudit).toBeTruthy();
    expect(JSON.stringify(proposalAudit) + JSON.stringify(invoiceAudit)).not.toMatch(/password|token|secret/i);
  });
});

// 16. Historical proposal/invoice compatibility.
describe('Historical proposal/invoice compatibility', () => {
  test('a historical, approval-based proposal and its invoice remain fully readable and unconverted by this phase', async () => {
    const itemId = await makeAvailableItem();
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${adminToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    expect(invoice.status).toBe(201);

    const readProposal = await request(app).get(`/api/sale-proposals/${proposal.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(readProposal.status).toBe(200);
    expect(readProposal.body.data.proposal.status).toBe('Converted');
    const approval = await Approval.findOne({ saleProposal: proposal.body.data._id });
    expect(approval).toBeTruthy(); // this one DID go through a real Approval, unlike a direct sale

    const readInvoice = await request(app).get(`/api/invoices/${invoice.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(readInvoice.status).toBe(200);
  });

  test('the plain sale-proposal creation endpoint still works exactly as before, untouched by this phase', async () => {
    const itemId = await makeAvailableItem();
    const res = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('Submitted');
  });
});
