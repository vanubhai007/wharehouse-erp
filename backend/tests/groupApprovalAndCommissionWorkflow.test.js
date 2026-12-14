// Phase 3: Group Approval (approvalController.decide generalized for a
// multi-item Owner-consolidated proposal) + Sales Agent Commission
// (agentCommissionController.calculateCommission's new multi-agent split).
// Covers multi-item group approval/rejection, mixed-agent items under one
// Owner proposal, percentage commission math, commission snapshots,
// duplicate prevention, legacy single-item/single-agent compatibility,
// and rollback/invalid-data handling.
const request = require('supertest');
const mongoose = require('mongoose');
const Item = require('../models/Item');
const SaleProposal = require('../models/SaleProposal');
const Approval = require('../models/Approval');
const AgentCommission = require('../models/AgentCommission');
const Invoice = require('../models/Invoice');
const SalesAgent = require('../models/SalesAgent');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let ownerApproverToken;
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@groupapproval.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Owner Approver', email: 'approver@groupapproval.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  ownerApproverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@groupapproval.com', password: 'ApproverPass123' })).body.data.token;

  const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Group Owner', phone: `9${Date.now()}`.slice(0, 10) });
  customerId = customer.body.data._id;

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Group Buyer', phone: `9${Date.now()}`.slice(0, 10) });
  buyerId = buyer.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeItem(overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `GroupItem ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

async function makeAgent(commissionPercent) {
  const email = `agent${Date.now()}${Math.random()}@groupapproval.com`.replace(/0\./, '');
  const res = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Agent', email, password: 'AgentPass123', commissionPercent });
  return res.body.data;
}

// No real application code path creates a multi-item proposal that is
// NOT already 'Converted' - createCombinedInvoice (Phase 2) always sets
// status 'Converted' immediately, mirroring the direct-sale pattern, with
// no approval step. Group Approval itself therefore has no reachable
// creation path today either - this directly inserts a Pending multi-item
// proposal + its Approval record, exactly the same documented technique
// used throughout this project to exercise a defensively-generalized code
// path that real application flow cannot currently reach.
async function makePendingGroupProposal(items) {
  const proposalNumber = `SP-GRP-${Date.now()}-${Math.random()}`;
  const proposal = await SaleProposal.create({
    proposalNumber,
    owner: customerId,
    buyer: buyerId,
    items: items.map((item) => ({ item: item._id, quantity: 1, proposedPrice: 1000, discountAmount: 0, gstPercent: 0 })),
    status: 'Approval Pending',
    createdBy: new mongoose.Types.ObjectId(),
  });
  await Item.updateMany({ _id: { $in: items.map((i) => i._id) } }, { status: 'Approval Pending' });
  const approval = await Approval.create({ saleProposal: proposal._id, requestedBy: new mongoose.Types.ObjectId(), decision: 'Pending' });
  return { proposal, approval };
}

describe('Group Approval - multi-item proposal', () => {
  test('Approving a group proposal moves every item in the group to Approved together', async () => {
    const item1 = await makeItem();
    const item2 = await makeItem();
    const { approval } = await makePendingGroupProposal([item1, item2]);

    const res = await request(app).post(`/api/approvals/${approval._id}/decide`).set('Authorization', `Bearer ${ownerApproverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    expect(res.status).toBe(200);
    expect(res.body.data.proposal.status).toBe('Approved');

    expect((await Item.findById(item1._id)).status).toBe('Approved');
    expect((await Item.findById(item2._id)).status).toBe('Approved');
  });

  test('Rejecting a group proposal returns every item in the group to Available for Sale together', async () => {
    const item1 = await makeItem();
    const item2 = await makeItem();
    const { approval } = await makePendingGroupProposal([item1, item2]);

    const res = await request(app).post(`/api/approvals/${approval._id}/decide`).set('Authorization', `Bearer ${ownerApproverToken}`).send({ decision: 'Rejected', remarks: 'not good enough' });
    expect(res.status).toBe(200);
    expect(res.body.data.proposal.status).toBe('Rejected');

    expect((await Item.findById(item1._id)).status).toBe('Available for Sale');
    expect((await Item.findById(item2._id)).status).toBe('Available for Sale');
  });

  test('a second decision on the same approval is rejected (409) - duplicate/conflicting decisions prevented, same as the legacy single-item path', async () => {
    const item1 = await makeItem();
    const { approval } = await makePendingGroupProposal([item1]);
    await request(app).post(`/api/approvals/${approval._id}/decide`).set('Authorization', `Bearer ${ownerApproverToken}`).send({ decision: 'Approved', remarks: 'ok' });

    const second = await request(app).post(`/api/approvals/${approval._id}/decide`).set('Authorization', `Bearer ${ownerApproverToken}`).send({ decision: 'Rejected', remarks: 'changed my mind' });
    expect(second.status).toBe(409);
    expect((await Item.findById(item1._id)).status).toBe('Approved'); // the first decision's effect stands, untouched by the rejected second attempt
  });

  test('invalid/missing item mid-group: the OTHER item in the group is never left partially approved (no partial approval within a group)', async () => {
    const item1 = await makeItem();
    const item2 = await makeItem();
    const { proposal, approval } = await makePendingGroupProposal([item1, item2]);
    await Item.deleteOne({ _id: item2._id }); // simulate an invalid mid-group item

    const res = await request(app).post(`/api/approvals/${approval._id}/decide`).set('Authorization', `Bearer ${ownerApproverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    expect(res.status).toBeGreaterThanOrEqual(400);

    // item1 must NOT have been approved just because it was processed
    // before item2 failed - the whole group's item-status changes are one
    // transaction.
    expect((await Item.findById(item1._id)).status).not.toBe('Approved');
    const freshProposal = await SaleProposal.findById(proposal._id);
    expect(freshProposal.status).toBe('Approval Pending'); // proposal.status itself never flipped either
  });

  test('legacy single-item approval is completely unaffected', async () => {
    const item = await makeItem();
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${adminToken}`);
    const approval = await Approval.findOne({ saleProposal: proposal.body.data._id, decision: 'Pending' });
    expect(approval).toBeTruthy();

    const res = await request(app).post(`/api/approvals/${approval._id}/decide`).set('Authorization', `Bearer ${ownerApproverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    expect(res.status).toBe(200);
    expect((await Item.findById(item._id)).status).toBe('Approved');
  });
});

describe('Sales Agent Commission - mixed agents under one Owner proposal', () => {
  test('two items under one Combined Invoice Owner proposal, attributed to two different Agents, each get their own AgentCommission record', async () => {
    const agentX = await makeAgent(10);
    const agentY = await makeAgent(20);
    const itemX = await makeItem({ salesAgent: agentX._id });
    const itemY = await makeItem({ salesAgent: agentY._id });

    const res = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemX._id, proposedPrice: 1000 }, { item: itemY._id, proposedPrice: 2000 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.data.saleProposals).toHaveLength(1); // same owner -> one consolidated proposal

    const proposalId = res.body.data.saleProposals[0];
    const commissions = await AgentCommission.find({ saleProposal: proposalId, activeForDuplicateCheck: true }).sort({ commissionAmount: 1 });
    expect(commissions).toHaveLength(2); // one per distinct agent, not one per proposal

    const forX = commissions.find((c) => String(c.agent) === String(agentX._id));
    const forY = commissions.find((c) => String(c.agent) === String(agentY._id));
    expect(forX.goodsValue).toBe(1000);
    expect(forX.commissionPercent).toBe(10);
    expect(forX.commissionAmount).toBe(100); // 1000 * 10%
    expect(forX.items.map(String)).toEqual([itemX._id]);

    expect(forY.goodsValue).toBe(2000);
    expect(forY.commissionPercent).toBe(20);
    expect(forY.commissionAmount).toBe(400); // 2000 * 20%
    expect(forY.items.map(String)).toEqual([itemY._id]);
  });

  test('two items with the SAME Agent under one Owner proposal are consolidated into one AgentCommission record (not split per item)', async () => {
    const agent = await makeAgent(15);
    const item1 = await makeItem({ salesAgent: agent._id });
    const item2 = await makeItem({ salesAgent: agent._id });

    const res = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: item1._id, proposedPrice: 1000 }, { item: item2._id, proposedPrice: 500 }],
    });
    const proposalId = res.body.data.saleProposals[0];

    const commissions = await AgentCommission.find({ saleProposal: proposalId, activeForDuplicateCheck: true });
    expect(commissions).toHaveLength(1);
    expect(commissions[0].goodsValue).toBe(1500); // summed across both items
    expect(commissions[0].commissionAmount).toBe(225); // 1500 * 15%
    expect(commissions[0].items).toHaveLength(2);
  });

  test('an item with no Sales Agent assigned contributes no commission, while a sibling item with one still gets its own record', async () => {
    const agent = await makeAgent(10);
    const noAgentItem = await makeItem();
    const withAgentItem = await makeItem({ salesAgent: agent._id });

    const res = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: noAgentItem._id, proposedPrice: 1000 }, { item: withAgentItem._id, proposedPrice: 500 }],
    });
    const proposalId = res.body.data.saleProposals[0];

    const commissions = await AgentCommission.find({ saleProposal: proposalId });
    expect(commissions).toHaveLength(1);
    expect(commissions[0].goodsValue).toBe(500); // only the agent-attributed item counts
  });

  test('commission rate is snapshotted - a later change to the Agent\'s commissionPercent never alters an already-created record', async () => {
    const agent = await makeAgent(10);
    const item = await makeItem({ salesAgent: agent._id });
    const res = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({ buyer: buyerId, items: [{ item: item._id, proposedPrice: 1000 }] });
    const proposalId = res.body.data.saleProposals[0];
    const commission = await AgentCommission.findOne({ saleProposal: proposalId });
    expect(commission.commissionPercent).toBe(10);
    expect(commission.commissionAmount).toBe(100);

    await SalesAgent.updateOne({ _id: agent._id }, { commissionPercent: 50 });

    const reread = await AgentCommission.findById(commission._id);
    expect(reread.commissionPercent).toBe(10); // unchanged
    expect(reread.commissionAmount).toBe(100); // unchanged
  });

  test('duplicate commission generation is prevented per agent, even when the manual endpoint is called again after the automatic hook already ran', async () => {
    const agentX = await makeAgent(10);
    const agentY = await makeAgent(20);
    const itemX = await makeItem({ salesAgent: agentX._id });
    const itemY = await makeItem({ salesAgent: agentY._id });

    const res = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemX._id, proposedPrice: 1000 }, { item: itemY._id, proposedPrice: 2000 }],
    });
    const proposalId = res.body.data.saleProposals[0];
    const countBefore = await AgentCommission.countDocuments({ saleProposal: proposalId });
    expect(countBefore).toBe(2);

    const manual = await request(app).post('/api/agent-commissions').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
    expect(manual.status).toBe(200); // already calculated for both agents
    expect(manual.body.data).toHaveLength(2);

    const countAfter = await AgentCommission.countDocuments({ saleProposal: proposalId });
    expect(countAfter).toBe(2); // no duplicates created
  });

  test('legacy single-item/single-agent commission calculation is completely unaffected', async () => {
    const agent = await makeAgent(12);
    // Phase F (pre-existing, confirmed by reading the code): for a NEW
    // invoice, Invoice.salesAgent - sourced from the ITEM's OWNER
    // Customer's linked Sales Agent - is the sole source of truth, not
    // Item.salesAgent directly. Linking the Customer here matches real
    // single-item application behavior exactly.
    const ownerPhone = `9${Date.now()}`.slice(0, 10);
    const owner = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Legacy Owner', phone: ownerPhone });
    const linked = await request(app).put(`/api/customers/${owner.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Legacy Owner', phone: ownerPhone, salesAgent: agent._id });
    expect(linked.status).toBe(200);
    const item = await makeItem({ owner: owner.body.data._id });
    const res = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    expect(res.status).toBe(201);

    const commission = await AgentCommission.findOne({ saleProposal: res.body.data.saleProposal });
    expect(commission).toBeTruthy();
    expect(commission.commissionAmount).toBe(120); // 1000 * 12%
    expect(commission.items).toEqual([]); // legacy path never populates the new array
  });
});
