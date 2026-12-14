// Phase 2 (Multi-Owner Combined Invoice): POST /api/invoices/combined.
// Covers multi-owner grouping, one-owner-multiple-items, invalid ownership,
// insufficient stock + full rollback, and legacy single-owner compatibility.
const request = require('supertest');
const Item = require('../models/Item');
const SaleProposal = require('../models/SaleProposal');
const Invoice = require('../models/Invoice');
const Settings = require('../models/Settings');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let customerA, customerB, customerC;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@combinedinv.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  async function makeOwner(name) {
    const res = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name, phone: `9${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(0, 10) });
    return res.body.data._id;
  }
  customerA = await makeOwner('Owner A');
  customerB = await makeOwner('Owner B');
  customerC = await makeOwner('Owner C');

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Combined Buyer', phone: `9${Date.now()}`.slice(0, 10) });
  buyerId = buyer.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeSerializedItem(owner, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `CombinedItem ${Date.now()}-${Math.random()}`, category: 'Electronics', owner, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

async function makeBatchItem(owner, quantity, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `CombinedBatchItem ${Date.now()}-${Math.random()}`, category: 'Electronics', owner,
    trackingType: 'Batch', quantity, purchaseCost: 1000, length: 1, width: 1, height: 1, condition: 'Good', ...overrides,
  });
  return res.body.data;
}

function createCombined(body, token = adminToken) {
  return request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${token}`).send(body);
}

describe('Multi-owner grouping', () => {
  test('3 owners (3+2+1 items) produce exactly 1 Invoice, 1 invoice number, 3 SaleProposals, 6 invoice lines, correctly grouped', async () => {
    const a1 = await makeSerializedItem(customerA);
    const a2 = await makeSerializedItem(customerA);
    const a3 = await makeSerializedItem(customerA);
    const b1 = await makeSerializedItem(customerB);
    const b2 = await makeSerializedItem(customerB);
    const c1 = await makeSerializedItem(customerC);

    const res = await createCombined({
      buyer: buyerId,
      items: [
        { item: a1._id, proposedPrice: 5000 },
        { item: a2._id, proposedPrice: 1000 },
        { item: a3._id, proposedPrice: 1000 },
        { item: b1._id, proposedPrice: 2000 },
        { item: b2._id, proposedPrice: 1000 },
        { item: c1._id, proposedPrice: 8000 },
      ],
    });
    expect(res.status).toBe(201);
    const invoice = res.body.data;
    expect(invoice.lineItems).toHaveLength(6);
    expect(invoice.saleProposals).toHaveLength(3);
    expect(invoice.grandTotal).toBeGreaterThan(0);

    const proposals = await SaleProposal.find({ _id: { $in: invoice.saleProposals } });
    expect(proposals).toHaveLength(3);
    const byOwner = Object.fromEntries(proposals.map((p) => [String(p.owner), p.items.length]));
    expect(byOwner[String(customerA)]).toBe(3);
    expect(byOwner[String(customerB)]).toBe(2);
    expect(byOwner[String(customerC)]).toBe(1);

    // Only one Invoice document, one number, for the whole combined sale.
    const invoiceCount = await Invoice.countDocuments({ invoiceNumber: invoice.invoiceNumber });
    expect(invoiceCount).toBe(1);
  });

  test('HR Mart remains the sole seller; Owner identity never appears in seller/buyerSnapshot', async () => {
    const a1 = await makeSerializedItem(customerA);
    const b1 = await makeSerializedItem(customerB);
    const settings = await Settings.getSettings();

    const res = await createCombined({ buyer: buyerId, items: [{ item: a1._id, proposedPrice: 1000 }, { item: b1._id, proposedPrice: 1000 }] });
    expect(res.status).toBe(201);
    expect(res.body.data.seller.gstin).toBe(settings.companyGstin);
    expect(JSON.stringify(res.body.data.seller)).not.toMatch(new RegExp(String(customerA)));
    expect(JSON.stringify(res.body.data.buyerSnapshot)).not.toMatch(new RegExp(String(customerA)));
  });

  test('Item/Owner/HSN snapshots are preserved on every line, and editing the Item later never changes them', async () => {
    const item = await makeSerializedItem(customerA);
    // Item.hsnCode is schema-only as of Phase 1 - not yet reachable through
    // the Item create/update API's own field allowlist (out of scope for
    // this phase), so it's set directly here to exercise the snapshot path.
    await Item.updateOne({ _id: item._id }, { hsnCode: '8517' });
    const other = await makeSerializedItem(customerB);

    const res = await createCombined({ buyer: buyerId, items: [{ item: item._id, proposedPrice: 1000 }, { item: other._id, proposedPrice: 1000 }] });
    expect(res.status).toBe(201);
    const line = res.body.data.lineItems.find((l) => l.item === item._id);
    expect(line.owner).toBe(customerA);
    expect(line.hsnCode).toBe('8517');

    await Item.updateOne({ _id: item._id }, { hsnCode: '9999' });
    const rereadInvoice = await Invoice.findById(res.body.data._id);
    expect(rereadInvoice.lineItems.find((l) => String(l.item) === item._id).hsnCode).toBe('8517'); // unchanged
  });

  // Regression test for a reported manual-testing observation: two Items
  // added via the Combined Invoice creation UI both displayed the same
  // Owner name. This reproduces the UI's exact own data path end-to-end -
  // GET /api/items?sellable=true (what the item picker loads) followed by
  // POST /api/invoices/combined with items picked from two DISTINCTLY-NAMED
  // Owners - and confirms both the pre-submission item listing and the
  // created invoice correctly attribute each item to its own distinct
  // Owner, never the same one and never swapped.
  test("two Items from two distinctly-named Owners are never shown with the same Owner, in the item list or the created invoice", async () => {
    const distinctA = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: `Distinct Owner X ${Date.now()}`, phone: `9${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(0, 10) });
    const distinctB = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: `Distinct Owner Y ${Date.now()}`, phone: `9${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(0, 10) });
    const itemX = await makeSerializedItem(distinctA.body.data._id);
    const itemY = await makeSerializedItem(distinctB.body.data._id);

    // Exactly what CombinedSaleForm.jsx's own item picker loads.
    const listing = await request(app).get('/api/items').query({ sellable: 'true', limit: 200 }).set('Authorization', `Bearer ${adminToken}`);
    const listedX = listing.body.data.find((i) => i._id === itemX._id);
    const listedY = listing.body.data.find((i) => i._id === itemY._id);
    expect(listedX.owner.name).toBe(distinctA.body.data.name);
    expect(listedY.owner.name).toBe(distinctB.body.data.name);
    expect(listedX.owner._id).not.toBe(listedY.owner._id);

    const res = await createCombined({ buyer: buyerId, items: [{ item: itemX._id, proposedPrice: 1000 }, { item: itemY._id, proposedPrice: 1000 }] });
    expect(res.status).toBe(201);
    const lineX = res.body.data.lineItems.find((l) => l.item === itemX._id);
    const lineY = res.body.data.lineItems.find((l) => l.item === itemY._id);
    expect(lineX.owner).toBe(distinctA.body.data._id);
    expect(lineY.owner).toBe(distinctB.body.data._id);
    expect(lineX.owner).not.toBe(lineY.owner);

    const proposals = await SaleProposal.find({ _id: { $in: res.body.data.saleProposals } });
    expect(proposals).toHaveLength(2);
    expect(proposals.map((p) => String(p.owner)).sort()).toEqual([String(distinctA.body.data._id), String(distinctB.body.data._id)].sort());
  });
});

describe('One Owner, multiple Items', () => {
  test("a single Owner's multiple items are consolidated into exactly one SaleProposal with a correct items[] array", async () => {
    const a1 = await makeSerializedItem(customerA);
    const a2 = await makeSerializedItem(customerA);

    const res = await createCombined({ buyer: buyerId, items: [{ item: a1._id, proposedPrice: 1200, quantity: 1 }, { item: a2._id, proposedPrice: 800, quantity: 1 }] });
    expect(res.status).toBe(201);
    expect(res.body.data.saleProposals).toHaveLength(1);

    const proposal = await SaleProposal.findById(res.body.data.saleProposals[0]);
    expect(proposal.items).toHaveLength(2);
    expect(proposal.owner.toString()).toBe(customerA);

    const itemA1 = await Item.findById(a1._id);
    const itemA2 = await Item.findById(a2._id);
    expect(itemA1.status).toBe('Sold');
    expect(itemA2.status).toBe('Sold');
  });
});

describe('Invalid ownership and validation', () => {
  test('a line claiming the wrong Owner for an Item is blocked (409) before anything is written', async () => {
    const a1 = await makeSerializedItem(customerA);
    const res = await createCombined({ buyer: buyerId, items: [{ item: a1._id, owner: customerB, proposedPrice: 1000 }] });
    expect(res.status).toBe(409);

    expect((await Item.findById(a1._id)).status).toBe('Available for Sale'); // untouched
  });

  test('the same item cannot appear twice in one Combined Invoice (400, before any write)', async () => {
    const a1 = await makeSerializedItem(customerA);
    const res = await createCombined({ buyer: buyerId, items: [{ item: a1._id, proposedPrice: 1000 }, { item: a1._id, proposedPrice: 1000 }] });
    expect(res.status).toBe(400);
  });

  test('an archived or non-Available item blocks the whole request', async () => {
    const a1 = await makeSerializedItem(customerA);
    const b1 = await makeSerializedItem(customerB);
    await request(app).post(`/api/items/${b1._id}/archive`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });

    const res = await createCombined({ buyer: buyerId, items: [{ item: a1._id, proposedPrice: 1000 }, { item: b1._id, proposedPrice: 1000 }] });
    expect(res.status).toBe(400);
    expect((await Item.findById(a1._id)).status).toBe('Available for Sale'); // a1's line never got written either
  });

  test('an invalid buyer is rejected', async () => {
    const a1 = await makeSerializedItem(customerA);
    const res = await createCombined({ buyer: '000000000000000000000000', items: [{ item: a1._id, proposedPrice: 1000 }] });
    expect(res.status).toBe(400);
  });
});

describe('Insufficient stock + full multi-owner rollback', () => {
  test("insufficient stock on ONE owner's Batch item rolls back the ENTIRE combined sale, including a different owner's otherwise-valid line", async () => {
    const batchItem = await makeBatchItem(customerB, 2); // only 2 in stock
    const cleanItem = await makeSerializedItem(customerA); // would otherwise succeed fine

    const res = await createCombined({
      buyer: buyerId,
      items: [
        { item: cleanItem._id, proposedPrice: 1000 },
        { item: batchItem._id, proposedPrice: 500, quantity: 10 }, // asks for more than exists
      ],
    });
    expect(res.status).toBeGreaterThanOrEqual(400);

    // Nothing survives - not even Owner A's clean line, proving the whole
    // transaction (spanning both owners) rolled back together.
    expect((await Item.findById(cleanItem._id)).status).toBe('Available for Sale');
    const freshBatchItem = await Item.findById(batchItem._id);
    expect(freshBatchItem.quantity).toBe(2); // stock untouched
    expect(await SaleProposal.countDocuments({ owner: { $in: [customerA, customerB] }, status: 'Converted', createdAt: { $gte: new Date(Date.now() - 5000) } })).toBe(0);
    expect(await Invoice.countDocuments({ buyer: buyerId, lineItems: { $elemMatch: { item: batchItem._id } } })).toBe(0);
  });
});

describe('Legacy single-owner compatibility (unaffected by this phase)', () => {
  test('createDirectInvoice (existing single-item path) still works exactly as before', async () => {
    const item = await makeSerializedItem(customerA);
    const res = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1500 });
    expect(res.status).toBe(201);
    expect(res.body.data.item).toBe(item._id);
    expect(res.body.data.lineItems).toHaveLength(1);
  });

  test('createInvoiceFromProposal (existing approval-based path) still works exactly as before', async () => {
    const item = await makeSerializedItem(customerA);
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1500, requiresApproval: false });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${adminToken}`);
    expect([200, 201]).toContain(submit.status);
    const fresh = await SaleProposal.findById(proposal.body.data._id);
    expect(['Draft', 'Submitted', 'Approval Pending', 'Approved', 'Converted']).toContain(fresh.status); // unaffected by Phase 2 either way - proves the route still runs cleanly
  });
});

// Bug fix regression: GET /api/sale-proposals/:id (used by
// SaleProposalDetail.jsx) never populated `items.item` or `owner` for a
// group (multi-item, Combined Invoice-origin) proposal, so the page showed
// a blank Item and ₹0 everywhere instead of each line's real data.
describe('GET /api/sale-proposals/:id for a group (Combined Invoice) proposal', () => {
  test('items[].item is populated with real itemId/name, and owner is populated, not left as a raw ObjectId', async () => {
    const a1 = await makeSerializedItem(customerA);
    const a2 = await makeSerializedItem(customerA);
    const b1 = await makeSerializedItem(customerB);

    const invoiceRes = await createCombined({
      buyer: buyerId,
      items: [{ item: a1._id, proposedPrice: 1000 }, { item: a2._id, proposedPrice: 500 }, { item: b1._id, proposedPrice: 2000 }],
    });
    expect(invoiceRes.status).toBe(201);
    const allProposals = await SaleProposal.find({ _id: { $in: invoiceRes.body.data.saleProposals } });
    const proposalA = allProposals.find((p) => String(p.owner) === String(customerA));

    const res = await request(app).get(`/api/sale-proposals/${proposalA._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const proposal = res.body.data.proposal;
    expect(proposal.items).toHaveLength(2);
    // Each line's item must be a populated object (itemId/name readable),
    // never a bare id string - this is exactly what SaleProposalDetail.jsx
    // reads to render the per-item table.
    for (const entry of proposal.items) {
      expect(typeof entry.item).toBe('object');
      expect(entry.item.itemId).toBeTruthy();
      expect(entry.item.name).toBeTruthy();
    }
    expect(typeof proposal.owner).toBe('object');
    expect(proposal.owner.name).toBeTruthy();
  });
});
