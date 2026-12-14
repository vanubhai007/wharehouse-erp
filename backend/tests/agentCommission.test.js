const request = require('supertest');
const Item = require('../models/Item');
// Sales Agent creation (in beforeAll) uses a transaction (see
// salesAgentController.createAgent), which a standalone mongod cannot run -
// this file needs the replica-set-backed harness for that reason, even
// though the commission logic itself does not use a session.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let salesToken;
let approverToken;
let customerId;
let buyerId;
let agentRecordId;
let agentAgentId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@commission.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@commission.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  const salesLogin = await request(app).post('/api/auth/login').send({ email: 'sales@commission.com', password: 'SalesPass123' });
  salesToken = salesLogin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@commission.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  const approverLogin = await request(app).post('/api/auth/login').send({ email: 'approver@commission.com', password: 'ApproverPass123' });
  approverToken = approverLogin.body.data.token;

  // Phase F Commission Integration: createInvoiceFromProposal now ALWAYS
  // writes an invoice's salesAgent field (even as null), so every invoice
  // created through this file's real HTTP flow is a "new invoice" under
  // the approved rule, which never falls back to Item.salesAgent. Giving
  // the shared customer the SAME agent as every item below preserves this
  // file's original intent and expected amounts exactly - commission now
  // flows through Invoice.salesAgent (the new, primary path) instead of
  // Item.salesAgent, with identical results. The dedicated
  // commissionSourceSelectionPhaseF.test.js file explicitly covers the
  // old-invoice (Item.salesAgent) path this file no longer exercises.
  const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Commission Owner', phone: '9555555555' });
  customerId = customer.body.data._id;

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Commission Buyer', phone: '9666666666' });
  buyerId = buyer.body.data._id;

  const agent = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Commission Agent', email: 'cagent@commission.com', password: 'AgentPass123', commissionPercent: 10 });
  // Linking the customer to the agent (after the agent exists) is what
  // makes createInvoiceFromProposal's snapshot set invoice.salesAgent -
  // see the Phase F comment above customerId's creation.
  await request(app).put(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Commission Owner', phone: '9555555555', salesAgent: agent.body.data._id });
  agentRecordId = agent.body.data._id;
  agentAgentId = agent.body.data.agentId;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

async function runChainToConverted(price, discount = 0) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000, salesAgent: agentRecordId });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });

  const proposal = await request(app)
    .post('/api/sale-proposals')
    .set('Authorization', `Bearer ${salesToken}`)
    .send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price, discountAmount: discount });

  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app)
    .post(`/api/approvals/${submit.body.data.approval._id}/decide`)
    .set('Authorization', `Bearer ${approverToken}`)
    .send({ decision: 'Approved', remarks: 'ok' });
  const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

  return { itemId: item.body.data._id, proposalId: proposal.body.data._id, invoiceId: invoice.body.data._id };
}

test('commission cannot be calculated before the proposal reaches Converted', async () => {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Early Item', category: 'Electronics', owner: customerId, purchaseCost: 1000, salesAgent: agentRecordId });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app)
    .post('/api/sale-proposals')
    .set('Authorization', `Bearer ${salesToken}`)
    .send({ item: item.body.data._id, buyer: buyerId, proposedPrice: 5000 });

  const res = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  expect(res.status).toBe(409);
});

test('commission is correctly calculated as goodsValue x commissionPercent once the sale is confirmed', async () => {
  const { proposalId } = await runChainToConverted(10000, 500); // goodsValue = 9500, 10% => 950

  // Since Phase 4, invoicing this (agent-attributed) proposal already
  // auto-created the commission - so the manual endpoint correctly returns
  // 200 (idempotent, already exists) rather than 201. The calculated
  // values must still be exactly correct either way.
  const res = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(res.status).toBe(200);
  expect(res.body.data.goodsValue).toBe(9500);
  expect(res.body.data.commissionPercent).toBe(10);
  expect(res.body.data.commissionAmount).toBe(950);
  expect(res.body.data.status).toBe('Pending');
});

test('re-requesting the same proposal is idempotent, not a second calculation', async () => {
  const { proposalId } = await runChainToConverted(4000);
  const first = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  const second = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(second.status).toBe(200);
  expect(second.body.data._id).toBe(first.body.data._id);
});

test('an item with no Sales Agent assigned produces no commission', async () => {
  // Uses its OWN customer (no linked agent) rather than the shared
  // customerId, which now has one (see the Phase F comment in beforeAll) -
  // this invoice is still "new" (salesAgent field present, value null), so
  // per the approved rule it correctly produces no commission regardless
  // of the item itself also having no agent.
  const noAgentCustomer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'No Agent Owner', phone: '9555555556' });
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'No Agent Item', category: 'Electronics', owner: noAgentCustomer.body.data._id, purchaseCost: 1000 }); // no salesAgent
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: 3000 });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

  const res = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  expect(res.status).toBe(400);
});

test('changing the agent\'s commission percent later never alters an already-calculated commission (historical snapshot)', async () => {
  const { proposalId } = await runChainToConverted(8000); // commissionPercent still 10 at this point
  const created = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(created.body.data.commissionPercent).toBe(10);
  expect(created.body.data.commissionAmount).toBe(800);

  // Admin changes the agent's rate going forward.
  const changeRate = await request(app)
    .put(`/api/sales-agents/${agentRecordId}/commission`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ commissionPercent: 25 });
  expect(changeRate.status).toBe(200);
  expect(changeRate.body.data.commissionPercent).toBe(25);

  // The already-created commission record is untouched.
  const refetch = await request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`);
  const sameRecord = refetch.body.data.find((c) => c._id === created.body.data._id);
  expect(sameRecord.commissionPercent).toBe(10);
  expect(sameRecord.commissionAmount).toBe(800);

  // A brand-new sale after the rate change picks up the new rate.
  const { proposalId: newProposalId } = await runChainToConverted(2000); // 25% => 500
  const newCommission = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: newProposalId });
  expect(newCommission.body.data.commissionPercent).toBe(25);
  expect(newCommission.body.data.commissionAmount).toBe(500);
});

test('marking a commission paid works once, and blocks a second attempt', async () => {
  const { proposalId } = await runChainToConverted(1000);
  const created = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });

  const paid = await request(app).post(`/api/agent-commissions/${created.body.data._id}/pay`).set('Authorization', `Bearer ${adminToken}`).send({ paymentReference: 'TXN-1' });
  expect(paid.status).toBe(200);
  expect(paid.body.data.status).toBe('Paid');

  const again = await request(app).post(`/api/agent-commissions/${created.body.data._id}/pay`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(again.status).toBe(409);
});

test('a non-Admin/Accounts role cannot calculate or pay commissions', async () => {
  const { proposalId } = await runChainToConverted(1500);
  const res = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${salesToken}`).send({ saleProposal: proposalId });
  expect(res.status).toBe(403);
});
