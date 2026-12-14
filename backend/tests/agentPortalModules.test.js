const request = require('supertest');
const Item = require('../models/Item');
// Sales Agent creation uses a transaction (see salesAgentController.createAgent).
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let salesToken;
let approverToken;
let customerId;

let agentARecordId, agentAToken;
let agentBRecordId, agentBToken;

let buyerActiveId; // one Active invoice through Agent A
let buyerVoidOnlyId; // only a Void invoice through Agent A
let buyerReversedId; // Active invoice, but commission later Reversed

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@portalmodules.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@portalmodules.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@portalmodules.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@portalmodules.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@portalmodules.com', password: 'ApproverPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'PortalModules Owner', phone: '9700000001' })).body.data._id;

  buyerActiveId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Active Buyer', phone: '9700000002' })).body.data._id;
  buyerVoidOnlyId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Void Only Buyer', phone: '9700000003' })).body.data._id;
  buyerReversedId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Reversed Commission Buyer', phone: '9700000004' })).body.data._id;

  const agentA = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Portal Modules Agent A', email: 'pmagenta@portalmodules.com', password: 'AgentPass123', commissionPercent: 10 });
  agentARecordId = agentA.body.data._id;
  agentAToken = (await request(app).post('/api/auth/login').send({ email: 'pmagenta@portalmodules.com', password: 'AgentPass123' })).body.data.token;

  const agentB = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Portal Modules Agent B', email: 'pmagentb@portalmodules.com', password: 'AgentPass123', commissionPercent: 15 });
  agentBRecordId = agentB.body.data._id;
  agentBToken = (await request(app).post('/api/auth/login').send({ email: 'pmagentb@portalmodules.com', password: 'AgentPass123' })).body.data.token;

  // Phase F Commission Integration: createInvoiceFromProposal now ALWAYS
  // writes an invoice's salesAgent field, so every invoice created through
  // this file's real HTTP flow is a "new invoice" under the approved
  // rule, which never falls back to Item.salesAgent. Every createSale()
  // call in this file uses Agent A, so linking the shared customer to
  // Agent A once here preserves every existing test's intent exactly, now
  // via Invoice.salesAgent.
  await request(app).put(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'PortalModules Owner', phone: '9700000001', salesAgent: agentARecordId });
}, 180000);

afterAll(async () => {
  await stopTestDb();
});

async function createSale(price, agentRecordId, buyerId) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: `PortalModules Item ${Date.now()}-${Math.random()}`,
      category: 'Electronics',
      owner: customerId,
      purchaseCost: 1000,
      mrp: price * 1.5,
      hrMartPrice: price,
      ...(agentRecordId ? { salesAgent: agentRecordId } : {}),
    });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  const invoiceRes = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  const invoice = invoiceRes.body.data;

  const commissions = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).query({ agent: agentRecordId });
  const commission = commissions.body.data.find((c) => (c.invoice?._id || c.invoice) === invoice._id);

  return { itemId: item.body.data._id, proposalId: proposal.body.data._id, invoice, commission };
}

let activeSale, voidOnlySale, reversedSale;

beforeAll(async () => {
  activeSale = await createSale(4000, agentARecordId, buyerActiveId);
  voidOnlySale = await createSale(2500, agentARecordId, buyerVoidOnlyId);
  await request(app).post(`/api/invoices/${voidOnlySale.invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test void' });

  reversedSale = await createSale(6000, agentARecordId, buyerReversedId);
  await request(app).post(`/api/agent-commissions/${reversedSale.commission._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test reversal' });
}, 60000);

// ---------------------------------------------------------------------
// MODULE 1 - MY OWNERS
// ---------------------------------------------------------------------
describe('My Owners', () => {
  test("Agent A sees the owner whose goods are assigned to them, with correct item/value aggregates", async () => {
    const res = await request(app).get('/api/agent-portal/owners').set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    const row = res.body.data.find((r) => r.owner._id === customerId);
    expect(row).toBeTruthy();
    expect(row.assignedItemCount).toBeGreaterThanOrEqual(3);
  });

  test('Agent A can view that owner detail, with only their own assigned items', async () => {
    const res = await request(app).get(`/api/agent-portal/owners/${customerId}`).set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.owner.customerId).toBeTruthy();
    expect(res.body.data.items.length).toBeGreaterThanOrEqual(3);
    expect(res.body.data.items[0]).toHaveProperty('mrp');
    expect(res.body.data.items[0]).toHaveProperty('hrMartPrice');
  });

  test('Agent B (no items assigned) gets an empty owner list, and 404 on the same owner id', async () => {
    const list = await request(app).get('/api/agent-portal/owners').set('Authorization', `Bearer ${agentBToken}`);
    expect(list.status).toBe(200);
    expect(list.body.data.length).toBe(0);

    const detail = await request(app).get(`/api/agent-portal/owners/${customerId}`).set('Authorization', `Bearer ${agentBToken}`);
    expect(detail.status).toBe(404);
  });
});

// ---------------------------------------------------------------------
// MODULE 2 - MY BUYERS
// ---------------------------------------------------------------------
describe('My Buyers', () => {
  test('Active Buyer is a completed buyer with a correct purchase total', async () => {
    const res = await request(app).get('/api/agent-portal/buyers').set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    const row = res.body.data.find((r) => r.buyer._id === buyerActiveId);
    expect(row.isCompletedBuyer).toBe(true);
    expect(row.purchaseTotal).toBeGreaterThan(0);
  });

  test('a Void-only buyer remains visible but is not a completed buyer, with zero purchase total', async () => {
    const res = await request(app).get('/api/agent-portal/buyers').set('Authorization', `Bearer ${agentAToken}`);
    const row = res.body.data.find((r) => r.buyer._id === buyerVoidOnlyId);
    expect(row).toBeTruthy(); // stays visible as historical, per Decision 1
    expect(row.isCompletedBuyer).toBe(false);
    expect(row.purchaseTotal).toBe(0);
    expect(row.linkedInvoiceCount).toBeGreaterThan(0);
    expect(row.qualifyingInvoiceCount).toBe(0);
  });

  test('a buyer whose only sale had its commission Reversed still counts as completed (invoice stayed Active)', async () => {
    const res = await request(app).get('/api/agent-portal/buyers').set('Authorization', `Bearer ${agentAToken}`);
    const row = res.body.data.find((r) => r.buyer._id === buyerReversedId);
    expect(row.isCompletedBuyer).toBe(true);
    expect(row.purchaseTotal).toBeGreaterThan(0);
  });

  test('Buyer detail shows every linked invoice with its real status, and totals Active invoices only', async () => {
    const res = await request(app).get(`/api/agent-portal/buyers/${buyerVoidOnlyId}`).set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.invoices.length).toBeGreaterThan(0);
    expect(res.body.data.invoices[0].status).toBe('Void');
    expect(res.body.data.purchaseTotal).toBe(0);
    expect(res.body.data.isCompletedBuyer).toBe(false);
  });

  test("Agent B cannot access Agent A's buyer detail - 404, not 403", async () => {
    const res = await request(app).get(`/api/agent-portal/buyers/${buyerActiveId}`).set('Authorization', `Bearer ${agentBToken}`);
    expect(res.status).toBe(404);
  });

  test('Agent B has no buyers at all (empty dataset)', async () => {
    const res = await request(app).get('/api/agent-portal/buyers').set('Authorization', `Bearer ${agentBToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

// ---------------------------------------------------------------------
// MODULE 3 - MY SALES
// ---------------------------------------------------------------------
describe('My Sales', () => {
  test('sales rows keep goods value, invoice amount and commission amount distinct and correct', async () => {
    const res = await request(app).get('/api/agent-portal/sales').set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    const row = res.body.data.find((r) => r.invoiceNumber === activeSale.invoice.invoiceNumber);
    expect(row).toBeTruthy();
    expect(row.goodsValue).toBe(4000);
    expect(row.invoiceAmount).toBe(activeSale.invoice.grandTotal);
    expect(row.commissionAmount).toBe(400); // 10% of 4000
    expect(row.goodsValue).not.toBe(row.commissionAmount);
  });

  test('a Reversed-commission sale remains visible in Sales history', async () => {
    const res = await request(app).get('/api/agent-portal/sales').set('Authorization', `Bearer ${agentAToken}`);
    const row = res.body.data.find((r) => r.invoiceNumber === reversedSale.invoice.invoiceNumber);
    expect(row).toBeTruthy();
    expect(row.commissionStatus).toBe('Reversed');
    expect(row.invoiceStatus).toBe('Active');
  });

  test('status filter narrows to Reversed commissions only', async () => {
    const res = await request(app).get('/api/agent-portal/sales').set('Authorization', `Bearer ${agentAToken}`).query({ status: 'Reversed' });
    expect(res.status).toBe(200);
    expect(res.body.data.every((r) => r.commissionStatus === 'Reversed')).toBe(true);
    expect(res.body.data.some((r) => r.invoiceNumber === reversedSale.invoice.invoiceNumber)).toBe(true);
  });

  test('search matches by invoice number', async () => {
    const res = await request(app).get('/api/agent-portal/sales').set('Authorization', `Bearer ${agentAToken}`).query({ search: activeSale.invoice.invoiceNumber });
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(1);
    expect(res.body.data[0].invoiceNumber).toBe(activeSale.invoice.invoiceNumber);
  });

  test('date filter excludes everything when given a far-future range', async () => {
    const res = await request(app).get('/api/agent-portal/sales').set('Authorization', `Bearer ${agentAToken}`).query({ from: '2999-01-01' });
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(0);
  });

  test('Agent B sees none of these sales (empty dataset)', async () => {
    const res = await request(app).get('/api/agent-portal/sales').set('Authorization', `Bearer ${agentBToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

// ---------------------------------------------------------------------
// MODULE 4 - MY INVOICES
// ---------------------------------------------------------------------
describe('My Invoices', () => {
  test('Void invoice remains in the historical list with its real status', async () => {
    const res = await request(app).get('/api/agent-portal/invoices').set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    const row = res.body.data.find((r) => r.invoiceNumber === voidOnlySale.invoice.invoiceNumber);
    expect(row).toBeTruthy();
    expect(row.invoiceStatus).toBe('Void');
  });

  test("Agent A can view their own invoice detail", async () => {
    const res = await request(app).get(`/api/agent-portal/invoices/${activeSale.invoice._id}`).set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.invoice.invoiceNumber).toBe(activeSale.invoice.invoiceNumber);
    expect(res.body.data.commission.commissionAmount).toBe(400);
  });

  test("Agent B cannot view Agent A's invoice detail - 404", async () => {
    const res = await request(app).get(`/api/agent-portal/invoices/${activeSale.invoice._id}`).set('Authorization', `Bearer ${agentBToken}`);
    expect(res.status).toBe(404);
  });

  test("Agent A can download their own invoice PDF", async () => {
    const res = await request(app).get(`/api/agent-portal/invoices/${activeSale.invoice._id}/pdf`).set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
  });

  test("Agent B cannot download Agent A's invoice PDF - 404, no PDF generated", async () => {
    const res = await request(app).get(`/api/agent-portal/invoices/${activeSale.invoice._id}/pdf`).set('Authorization', `Bearer ${agentBToken}`);
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).not.toContain('application/pdf');
  });
});

// ---------------------------------------------------------------------
// MODULE 5 - MY PERFORMANCE
// ---------------------------------------------------------------------
describe('My Performance', () => {
  test('totals are correct and do not double-count the Void-only or double-count any invoice', async () => {
    const res = await request(app).get('/api/agent-portal/performance').set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    // Active-only buyers: Active buyer + Reversed-commission buyer = 2 (void-only excluded)
    expect(d.totalBuyers).toBe(2);
    // Total invoices retains all 3 (Active, Void, Active-with-reversed-commission)
    expect(d.totalInvoices).toBe(3);
    expect(d.qualifyingSalesCount).toBe(2); // only the 2 Active invoices
    expect(d.purchaseTotal).toBe(activeSale.invoice.grandTotal + reversedSale.invoice.grandTotal);
    expect(d.reversedCommission).toBeGreaterThanOrEqual(600); // 10% of 6000
  });

  test('New Buyers This Month only counts buyers whose earliest Active invoice falls in the current month', async () => {
    const res = await request(app).get('/api/agent-portal/performance').set('Authorization', `Bearer ${agentAToken}`);
    // All test sales happen "now", so both completed buyers should count as new this month.
    expect(res.body.data.newBuyersThisMonth).toBe(2);
  });

  test('a far-future date range returns zeroed, not broken, metrics', async () => {
    const res = await request(app).get('/api/agent-portal/performance').set('Authorization', `Bearer ${agentAToken}`).query({ from: '2999-01-01', to: '2999-12-31' });
    expect(res.status).toBe(200);
    expect(res.body.data.qualifyingSalesCount).toBe(0);
    expect(res.body.data.purchaseTotal).toBe(0);
    expect(res.body.data.averageInvoiceValue).toBe(0);
  });

  test('Agent B (no sales at all) gets cleanly zeroed performance metrics, not an error', async () => {
    const res = await request(app).get('/api/agent-portal/performance').set('Authorization', `Bearer ${agentBToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.totalBuyers).toBe(0);
    expect(res.body.data.totalInvoices).toBe(0);
    expect(res.body.data.qualifyingSalesCount).toBe(0);
    expect(res.body.data.purchaseTotal).toBe(0);
    expect(res.body.data.averageInvoiceValue).toBe(0);
  });
});

// ---------------------------------------------------------------------
// SECURITY REGRESSION
// ---------------------------------------------------------------------
describe('Security regression', () => {
  test('Sales Agent still gets 403 from general restricted ERP APIs', async () => {
    const items = await request(app).get('/api/items').set('Authorization', `Bearer ${agentAToken}`);
    expect(items.status).toBe(403);
    const invoices = await request(app).get('/api/invoices').set('Authorization', `Bearer ${agentAToken}`);
    expect(invoices.status).toBe(403);
    const buyers = await request(app).get('/api/buyers').set('Authorization', `Bearer ${agentAToken}`);
    expect(buyers.status).toBe(403);
  });

  test('Admin and Sales/Buyer Manager cannot use any of the new Agent Portal module routes', async () => {
    const asAdmin = await request(app).get('/api/agent-portal/owners').set('Authorization', `Bearer ${adminToken}`);
    expect(asAdmin.status).toBe(403);
    const asSales = await request(app).get('/api/agent-portal/buyers').set('Authorization', `Bearer ${salesToken}`);
    expect(asSales.status).toBe(403);
  });

  test('an agent id supplied via query string is ignored - identity always comes from the JWT', async () => {
    const res = await request(app)
      .get('/api/agent-portal/owners')
      .query({ agent: agentBRecordId })
      .set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    // Still Agent A's own data, not Agent B's (empty) data - the query param had no effect.
    expect(res.body.data.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------
// STAGE 2 - additional security verification requested explicitly in the
// Stage 2 task (unauthenticated access, agent-id injection on every new
// endpoint, quotation-only non-attribution, and the full Admin/Accounts
// role-isolation sweep).
// ---------------------------------------------------------------------
describe('Stage 2 security verification', () => {
  test('unauthenticated requests are rejected on every new endpoint', async () => {
    const paths = [
      '/api/agent-portal/owners',
      `/api/agent-portal/owners/${customerId}`,
      '/api/agent-portal/buyers',
      `/api/agent-portal/buyers/${buyerActiveId}`,
      '/api/agent-portal/sales',
      '/api/agent-portal/invoices',
      `/api/agent-portal/invoices/${activeSale.invoice._id}`,
      `/api/agent-portal/invoices/${activeSale.invoice._id}/pdf`,
      '/api/agent-portal/performance',
    ];
    for (const path of paths) {
      const res = await request(app).get(path);
      expect(res.status).toBe(401);
    }
  });

  test('an agent id supplied via query string is ignored on Buyers, Sales, Invoices and Performance too', async () => {
    const buyers = await request(app).get('/api/agent-portal/buyers').query({ agent: agentBRecordId }).set('Authorization', `Bearer ${agentAToken}`);
    expect(buyers.body.data.length).toBeGreaterThan(0);

    const sales = await request(app).get('/api/agent-portal/sales').query({ agent: agentBRecordId }).set('Authorization', `Bearer ${agentAToken}`);
    expect(sales.body.data.length).toBeGreaterThan(0);

    const invoices = await request(app).get('/api/agent-portal/invoices').query({ agent: agentBRecordId }).set('Authorization', `Bearer ${agentAToken}`);
    expect(invoices.body.data.length).toBeGreaterThan(0);

    const performance = await request(app).get('/api/agent-portal/performance').query({ agent: agentBRecordId }).set('Authorization', `Bearer ${agentAToken}`);
    expect(performance.body.data.totalInvoices).toBeGreaterThan(0);
  });

  test('a quotation-only transaction (no invoice, no commission) never appears in Sales, Buyers, Invoices or Performance', async () => {
    const buyerForQuote = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Quote Only Buyer', phone: '9700000009' })).body.data._id;
    const item = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `PortalModules Quote Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000, salesAgent: agentARecordId });
    await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
    const quotation = await request(app)
      .post('/api/invoices/quotation')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ item: item.body.data._id, buyer: buyerForQuote, unitPrice: 9999 });
    expect(quotation.status).toBe(201);
    expect(quotation.body.data.type).toBe('Quotation');

    const sales = await request(app).get('/api/agent-portal/sales').set('Authorization', `Bearer ${agentAToken}`);
    expect(sales.body.data.some((r) => r.invoiceNumber === quotation.body.data.invoiceNumber)).toBe(false);

    const buyers = await request(app).get('/api/agent-portal/buyers').set('Authorization', `Bearer ${agentAToken}`);
    expect(buyers.body.data.some((r) => r.buyer._id === buyerForQuote)).toBe(false);

    const invoices = await request(app).get('/api/agent-portal/invoices').set('Authorization', `Bearer ${agentAToken}`);
    expect(invoices.body.data.some((r) => r.invoiceNumber === quotation.body.data.invoiceNumber)).toBe(false);

    // Confirm it didn't inflate Performance totals either.
    const before = await request(app).get('/api/agent-portal/performance').set('Authorization', `Bearer ${agentAToken}`);
    expect(before.body.data.totalInvoices).toBe(3); // unchanged: Active, Void, Active-with-reversed-commission only
  });

  test('Admin and Sales/Buyer Manager cannot reach Sales, Invoices or Performance either', async () => {
    const sales = await request(app).get('/api/agent-portal/sales').set('Authorization', `Bearer ${adminToken}`);
    expect(sales.status).toBe(403);
    const invoices = await request(app).get('/api/agent-portal/invoices').set('Authorization', `Bearer ${salesToken}`);
    expect(invoices.status).toBe(403);
    const performance = await request(app).get('/api/agent-portal/performance').set('Authorization', `Bearer ${adminToken}`);
    expect(performance.status).toBe(403);
    const ownerDetail = await request(app).get(`/api/agent-portal/owners/${customerId}`).set('Authorization', `Bearer ${salesToken}`);
    expect(ownerDetail.status).toBe(403);
    const invoicePdf = await request(app).get(`/api/agent-portal/invoices/${activeSale.invoice._id}/pdf`).set('Authorization', `Bearer ${adminToken}`);
    expect(invoicePdf.status).toBe(403);
  });

  test('My Invoice detail never exposes internal cost/margin fields or the buyer global advance balance', async () => {
    const res = await request(app).get(`/api/agent-portal/invoices/${activeSale.invoice._id}`).set('Authorization', `Bearer ${agentAToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.invoice.item).not.toHaveProperty('purchaseCost');
    expect(res.body.data.invoice.item).not.toHaveProperty('estimatedResaleValue');
    expect(res.body.data.invoice.buyer).not.toHaveProperty('advanceBalance');
  });
});
