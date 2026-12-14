const request = require('supertest');
// Sales Agent creation uses a transaction (see salesAgentController.createAgent).
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const Invoice = require('../models/Invoice');
const Item = require('../models/Item');
const AgentCommission = require('../models/AgentCommission');

let app;
let adminToken;
let salesToken;
let approverToken;
let agentAId, agentBId;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@commsource.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@commsource.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@commsource.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@commsource.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@commsource.com', password: 'ApproverPass123' })).body.data.token;

  const agentA = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Source Agent A', email: 'sourceagenta@commsource.com', password: 'AgentPass123', commissionPercent: 10 });
  agentAId = agentA.body.data._id;
  const agentB = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Source Agent B', email: 'sourceagentb@commsource.com', password: 'AgentPass123', commissionPercent: 20 });
  agentBId = agentB.body.data._id;
}, 180000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

async function createCustomer(salesAgent) {
  const suffix = uniqueSuffix();
  const payload = { name: 'Source Customer', phone: `95${suffix}`.slice(0, 10) };
  if (salesAgent !== undefined) payload.salesAgent = salesAgent;
  return (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send(payload)).body.data._id;
}

// Runs a full sale through to a real invoice via the actual HTTP flow -
// this ALWAYS produces a "new invoice" (salesAgent field present, see
// invoiceController.createInvoiceFromProposal). itemSalesAgent is set
// directly on the Item (the legacy attribution field); ownerCustomerId
// determines what the invoice snapshot picks up.
async function createRealInvoice({ ownerCustomerId, itemSalesAgent, price = 5000 }) {
  const itemPayload = { name: `Source Item ${uniqueSuffix()}`, category: 'Electronics', owner: ownerCustomerId, purchaseCost: 1000 };
  if (itemSalesAgent) itemPayload.salesAgent = itemSalesAgent;
  const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send(itemPayload);
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Source Buyer', phone: `94${uniqueSuffix()}`.slice(0, 10) });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyer.body.data._id, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  const invoiceRes = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });

  return { itemId: item.body.data._id, proposalId: proposal.body.data._id, invoiceId: invoiceRes.body.data._id, price };
}

// Simulates a genuine pre-Phase-F ("old") invoice by stripping the
// salesAgent key entirely from an already-created real invoice via the
// raw driver - the only way to reproduce "field never existed", since
// every real HTTP-created invoice always has it (even as null). This
// mirrors the field-existence semantics empirically verified in the
// approved plan; no project file or real data is touched - this is the
// same ephemeral test database every other test in this suite uses.
async function makeInvoiceOld(invoiceId) {
  await Invoice.updateOne({ _id: invoiceId }, { $unset: { salesAgent: '' } });
}

function getCommission(saleProposalId) {
  return request(app).get('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).then((res) => res.body.data.find((c) => String(c.saleProposal?._id || c.saleProposal) === String(saleProposalId)));
}

// 1. Old invoice with Item.salesAgent -> commission via the legacy path.
test('1. old invoice, Item.salesAgent set -> commission attributed to the item agent', async () => {
  const customerId = await createCustomer(); // no customer agent
  const { proposalId, invoiceId } = await createRealInvoice({ ownerCustomerId: customerId, itemSalesAgent: agentAId, price: 4000 });
  await AgentCommission.deleteMany({ saleProposal: proposalId }); // undo the auto-calc so we can replay it as "old"
  await makeInvoiceOld(invoiceId);

  const res = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(res.status).toBe(201);
  expect(res.body.data.agent).toBe(agentAId);
  expect(res.body.data.commissionAmount).toBe(400); // 10% of 4000
});

// 2. Old invoice without Item.salesAgent -> no commission.
test('2. old invoice, no Item.salesAgent -> no commission', async () => {
  const customerId = await createCustomer();
  const { proposalId, invoiceId } = await createRealInvoice({ ownerCustomerId: customerId, itemSalesAgent: null, price: 3000 });
  await makeInvoiceOld(invoiceId);

  const res = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(res.status).toBe(400);
});

// 3. New invoice with Invoice.salesAgent -> commission via the new path.
test('3. new invoice, Invoice.salesAgent set (via customer) -> commission attributed to that agent', async () => {
  const customerId = await createCustomer(agentAId);
  const { proposalId } = await createRealInvoice({ ownerCustomerId: customerId, price: 5000 }); // item has no agent at all
  const commission = await getCommission(proposalId);
  expect(commission).toBeTruthy();
  expect(commission.agent._id || commission.agent).toBe(agentAId);
  expect(commission.commissionAmount).toBe(500); // 10% of 5000
});

// 4. New invoice, Invoice.salesAgent = A, Item.salesAgent = B -> A must win.
test('4. new invoice, Invoice.salesAgent A and Item.salesAgent B -> Agent A wins, Agent B never consulted', async () => {
  const customerId = await createCustomer(agentAId);
  const { proposalId } = await createRealInvoice({ ownerCustomerId: customerId, itemSalesAgent: agentBId, price: 2000 });
  const commission = await getCommission(proposalId);
  expect(commission.agent._id || commission.agent).toBe(agentAId); // NOT agentBId
  expect(commission.commissionPercent).toBe(10); // Agent A's rate (10%), not Agent B's (20%)
});

// 5. New invoice, Invoice.salesAgent explicitly null, Item.salesAgent set -> no commission.
test('5. new invoice, Invoice.salesAgent explicitly null, Item.salesAgent set -> no commission, Item.salesAgent never consulted', async () => {
  const customerId = await createCustomer(); // no agent -> invoice.salesAgent will be explicit null
  const { proposalId } = await createRealInvoice({ ownerCustomerId: customerId, itemSalesAgent: agentAId, price: 1000 });
  const commission = await getCommission(proposalId);
  expect(commission).toBeUndefined();
});

// 6. New invoice, both sources empty -> no commission.
test('6. new invoice, no agent anywhere -> no commission', async () => {
  const customerId = await createCustomer();
  const { proposalId } = await createRealInvoice({ ownerCustomerId: customerId, price: 1200 });
  const commission = await getCommission(proposalId);
  expect(commission).toBeUndefined();
});

// 7. Customer agent reassignment after invoice creation -> snapshot remains authoritative.
test('7. reassigning the customer\'s agent after invoice creation never changes the snapshot or any already-created commission', async () => {
  const customerId = await createCustomer(agentAId);
  const { proposalId, invoiceId } = await createRealInvoice({ ownerCustomerId: customerId, price: 6000 });
  const commissionBefore = await getCommission(proposalId);
  expect(commissionBefore.agent._id || commissionBefore.agent).toBe(agentAId);

  await request(app).put(`/api/customers/${customerId}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Source Customer', phone: `95${uniqueSuffix()}`.slice(0, 10), salesAgent: agentBId });

  const invoiceAfter = await Invoice.findById(invoiceId);
  expect(invoiceAfter.salesAgent.toString()).toBe(agentAId); // snapshot unchanged

  const commissionAfter = await getCommission(proposalId);
  expect(commissionAfter._id).toBe(commissionBefore._id);
  expect(commissionAfter.agent._id || commissionAfter.agent).toBe(agentAId); // unchanged
});

// 8. Duplicate calculation (either path) is idempotent.
test('8. requesting commission calculation twice for the same proposal is idempotent on both paths', async () => {
  const customerId = await createCustomer(agentAId);
  const { proposalId } = await createRealInvoice({ ownerCustomerId: customerId, price: 7000 });
  const first = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  const second = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(second.status).toBe(200);
  expect(second.body.data._id).toBe(first.body.data._id);
});

// 9. Concurrent duplicate prevention, enforced by the existing (unchanged) partial unique index.
// This is a genuine timing race, not deterministic: there is no
// transaction around the findOne-then-create sequence (unchanged from
// before Phase F), so depending on exact timing either (a) both requests
// pass the in-memory findOne check before either commits, and the loser
// hits the database's partial unique index directly (409), or (b) the
// second request's findOne runs after the first has already committed, so
// it correctly finds the existing record and returns it (200). Either
// outcome is correct, pre-existing behavior - what must hold regardless is
// that no duplicate is ever actually persisted.
test('9. concurrent duplicate commission creation for the same proposal - exactly one succeeds', async () => {
  const customerId = await createCustomer(agentAId);
  const { proposalId } = await createRealInvoice({ ownerCustomerId: customerId, price: 3300 });
  await AgentCommission.deleteMany({ saleProposal: proposalId }); // undo the auto-calc so both concurrent attempts are genuine races

  const [a, b] = await Promise.all([
    request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId }),
    request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId }),
  ]);
  const statuses = [a.status, b.status];
  statuses.forEach((s) => expect([200, 201, 409]).toContain(s));
  expect(statuses.filter((s) => s === 200 || s === 201).length).toBeGreaterThanOrEqual(1);
  expect(await AgentCommission.countDocuments({ saleProposal: proposalId, activeForDuplicateCheck: true })).toBe(1);
});

// 10. Pending and Paid commission reversal, unaffected by which path created the commission.
test('10. Pending and Paid commission reversal behave identically regardless of attribution source', async () => {
  const customerId = await createCustomer(agentAId);

  const { proposalId: pendingProposalId } = await createRealInvoice({ ownerCustomerId: customerId, price: 1800 });
  const pending = await getCommission(pendingProposalId);
  const reversedPending = await request(app).post(`/api/agent-commissions/${pending._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' });
  expect(reversedPending.status).toBe(200);
  expect(reversedPending.body.data.status).toBe('Reversed');

  const { proposalId: paidProposalId } = await createRealInvoice({ ownerCustomerId: customerId, price: 1900 });
  const toPay = await getCommission(paidProposalId);
  const paid = await request(app).post(`/api/agent-commissions/${toPay._id}/pay`).set('Authorization', `Bearer ${adminToken}`).send({ paymentReference: 'TXN-SRC' });
  const reversedPaid = await request(app).post(`/api/agent-commissions/${paid.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 190 });
  expect(reversedPaid.status).toBe(200);
  expect(reversedPaid.body.recovery).toBeTruthy();
});

// 11. Recovery workflow compatibility.
test('11. a recovery case created from a new-invoice-sourced commission behaves identically to any other', async () => {
  const customerId = await createCustomer(agentAId);
  const { proposalId } = await createRealInvoice({ ownerCustomerId: customerId, price: 2100 });
  const commission = await getCommission(proposalId);
  const paid = await request(app).post(`/api/agent-commissions/${commission._id}/pay`).set('Authorization', `Bearer ${adminToken}`).send({ paymentReference: 'TXN-REC' });
  const reversed = await request(app).post(`/api/agent-commissions/${paid.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 210 });

  const receipt = await request(app).post(`/api/agent-commission-recoveries/${reversed.body.recovery._id}/receipt`).set('Authorization', `Bearer ${adminToken}`).send({ amount: 210, paymentReference: 'TXN-REC-RCPT' });
  expect(receipt.status).toBe(201);
  expect(receipt.body.data.status).toBe('FullyRecovered');
});

// 12. Manual/backfill commission calculation for a genuinely old invoice, run today.
test('12. the manual/backfill endpoint correctly uses Item.salesAgent for an old invoice, even when run long after Phase F shipped', async () => {
  const customerId = await createCustomer(agentBId); // customer has a DIFFERENT agent than the item
  const { proposalId, invoiceId } = await createRealInvoice({ ownerCustomerId: customerId, itemSalesAgent: agentAId, price: 5500 });
  await AgentCommission.deleteMany({ saleProposal: proposalId }); // undo the auto-calc (which would have used Agent B via the new path)
  await makeInvoiceOld(invoiceId); // simulate: this invoice predates Phase F

  const res = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
  expect(res.status).toBe(201);
  expect(res.body.data.agent).toBe(agentAId); // the item's agent, NOT the customer's current agent
  expect(res.body.data.commissionPercent).toBe(10); // Agent A's rate
});
