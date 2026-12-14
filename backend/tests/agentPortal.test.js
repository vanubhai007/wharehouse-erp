const request = require('supertest');
const Item = require('../models/Item');
// Sales Agent creation uses a transaction (see salesAgentController.createAgent).
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let salesToken;
let approverToken;
let customerId;
let buyerId;

let agentOneRecordId, agentOneAgentId, agentOneLoginToken;
let agentTwoAgentId, agentTwoLoginToken;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@portal.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@portal.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@portal.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@portal.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@portal.com', password: 'ApproverPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Portal Owner', phone: '9777777777' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Portal Buyer', phone: '9888888888' })).body.data._id;

  const agentOne = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Portal Agent One', email: 'pagent1@portal.com', password: 'AgentPass123', commissionPercent: 10 });
  agentOneRecordId = agentOne.body.data._id;
  agentOneAgentId = agentOne.body.data.agentId;
  agentOneLoginToken = (await request(app).post('/api/auth/login').send({ agentId: agentOneAgentId, password: 'AgentPass123' })).body.data.token;

  const agentTwo = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Portal Agent Two', email: 'pagent2@portal.com', password: 'AgentPass123', commissionPercent: 20 });
  agentTwoAgentId = agentTwo.body.data.agentId;
  agentTwoLoginToken = (await request(app).post('/api/auth/login').send({ agentId: agentTwoAgentId, password: 'AgentPass123' })).body.data.token;

  // Phase F Commission Integration: createInvoiceFromProposal now ALWAYS
  // writes an invoice's salesAgent field, so every invoice created through
  // this file's real HTTP flow is a "new invoice" under the approved
  // rule, which never falls back to Item.salesAgent. Every real sale in
  // this file is attributed to Agent One (Agent Two is only used to log
  // in and check portal isolation, never to attribute a real sale), so
  // linking the shared customer to Agent One here preserves every
  // existing test's intent exactly, now via Invoice.salesAgent.
  await request(app).put(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Portal Owner', phone: '9777777777', salesAgent: agentOneRecordId });
}, 180000);

afterAll(async () => {
  await stopTestDb();
});

async function sellItemForAgent(price, agentRecordId, ownerId = customerId) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: `Portal Item ${Date.now()}-${Math.random()}`,
      category: 'Electronics',
      owner: ownerId,
      purchaseCost: 1000,
      ...(agentRecordId ? { salesAgent: agentRecordId } : {}),
    });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  return { itemId: item.body.data._id, proposalId: proposal.body.data._id, invoice: invoice.body.data };
}

test('GAP FIX: invoicing an agent-attributed item automatically creates its commission, with no separate call', async () => {
  const { proposalId } = await sellItemForAgent(5000, agentOneRecordId);

  const commissions = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).query({ agent: agentOneRecordId });
  const auto = commissions.body.data.find((c) => c.saleProposal === proposalId || c.saleProposal?._id === proposalId);
  expect(auto).toBeTruthy();
  expect(auto.commissionAmount).toBe(500); // 10% of 5000
});

test('an invoice for an item with no Sales Agent still works exactly as before - no commission, no error', async () => {
  // Uses its OWN customer (no linked agent) rather than the shared
  // customerId, which now has one (see the Phase F comment in beforeAll) -
  // this invoice is still "new" (salesAgent field present, value null), so
  // per the approved rule it correctly produces no commission regardless
  // of the item itself also having no agent.
  const noAgentCustomer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'No Agent Portal Owner', phone: '9777777778' });
  const { invoice } = await sellItemForAgent(3000, null, noAgentCustomer.body.data._id);
  expect(invoice.grandTotal).toBeGreaterThan(0); // invoice itself succeeded, unaffected

  const commissions = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const none = commissions.body.data.find((c) => c.invoice?._id === invoice._id || c.invoice === invoice._id);
  expect(none).toBeUndefined();
});

test("Agent One's dashboard shows only their own customers, items and earnings", async () => {
  await sellItemForAgent(6000, agentOneRecordId); // another sale for agent one

  const dash = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(dash.status).toBe(200);
  expect(dash.body.data.agent.agentId).toBe(agentOneAgentId);
  expect(dash.body.data.soldItems.length).toBeGreaterThanOrEqual(2);
  expect(dash.body.data.pendingEarnings).toBeGreaterThan(0);
  expect(dash.body.data.expectedEarnings).toBe(dash.body.data.pendingEarnings);
});

test("Agent Two sees none of Agent One's data - strict server-side scoping, not just a missing UI filter", async () => {
  const dash = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${agentTwoLoginToken}`);
  expect(dash.status).toBe(200);
  expect(dash.body.data.agent.agentId).toBe(agentTwoAgentId);
  expect(dash.body.data.soldItems.length).toBe(0);
  expect(dash.body.data.pendingEarnings).toBe(0);
});

test('Admin and Staff cannot use the Agent Portal routes (they are Sales-Agent-only)', async () => {
  const asAdmin = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${adminToken}`);
  expect(asAdmin.status).toBe(403);
  const asSales = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${salesToken}`);
  expect(asSales.status).toBe(403);
});

test('a Sales Agent can never change any commission rate, even their own', async () => {
  const res = await request(app)
    .put(`/api/sales-agents/${agentOneRecordId}/commission`)
    .set('Authorization', `Bearer ${agentOneLoginToken}`)
    .send({ commissionPercent: 50 });
  expect(res.status).toBe(403);
});

test('Admin-set customer support number appears in the Agent Portal dashboard', async () => {
  await request(app).put('/api/settings').set('Authorization', `Bearer ${adminToken}`).send({ customerSupportPhone: '+91-9000090000' });
  const dash = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(dash.body.data.customerSupportPhone).toBe('+91-9000090000');
});

test('SECURITY: a Sales Agent cannot reach any general ERP endpoint, even read-only ones, only the Agent Portal and /auth', async () => {
  const items = await request(app).get('/api/items').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(items.status).toBe(403);
  const customers = await request(app).get('/api/customers').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(customers.status).toBe(403);
  const buyers = await request(app).get('/api/buyers').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(buyers.status).toBe(403);
  const invoices = await request(app).get('/api/invoices').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(invoices.status).toBe(403);

  // The Agent Portal and the universal /auth endpoints must still work.
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(me.status).toBe(200);
  const dashboard = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(dashboard.status).toBe(200);
});

test("an agent's own commission history endpoint is scoped the same way as the dashboard", async () => {
  const history = await request(app).get('/api/agent-portal/commissions').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(history.status).toBe(200);
  expect(history.body.data.length).toBeGreaterThan(0);

  const otherHistory = await request(app).get('/api/agent-portal/commissions').set('Authorization', `Bearer ${agentTwoLoginToken}`);
  expect(otherHistory.body.data.length).toBe(0);
});

// Phase C-1 additive checks.
test('dashboard now also returns reversedEarnings, outstandingRecoveryAmount and the agent\'s own phone/email', async () => {
  const dash = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(dash.status).toBe(200);
  expect(dash.body.data).toHaveProperty('reversedEarnings');
  expect(dash.body.data).toHaveProperty('outstandingRecoveryAmount');
  expect(dash.body.data.agent).toHaveProperty('email', 'pagent1@portal.com');
  expect(dash.body.data.agent).toHaveProperty('phone');
});

test('commission history supports an optional date-range filter without breaking the unfiltered case', async () => {
  const unfiltered = await request(app).get('/api/agent-portal/commissions').set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(unfiltered.body.data.length).toBeGreaterThan(0);

  const farFuture = await request(app)
    .get('/api/agent-portal/commissions')
    .query({ from: '2999-01-01' })
    .set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(farFuture.status).toBe(200);
  expect(farFuture.body.data.length).toBe(0);

  const wideRange = await request(app)
    .get('/api/agent-portal/commissions')
    .query({ from: '2000-01-01', to: '2999-01-01' })
    .set('Authorization', `Bearer ${agentOneLoginToken}`);
  expect(wideRange.body.data.length).toBe(unfiltered.body.data.length);
});
