// Permanent Sale Proposal Delete (Global Delete Management System): covers
// authorized/unauthorized delete, the mandatory reason, duplicate-delete
// safety, every dependency-based rejection (Approval, Invoice, Dispatch,
// Settlement, StockAllocation), and the enhanced Converted-proposal path
// (safe stock reversal before delete) - proving a proposal that ever went
// anywhere is never deletable while Cancel stays fully independent.
const request = require('supertest');
// Draft/submit/cancel all use a transaction (stock allocation) - same
// reason every other test file exercising this lifecycle already uses the
// replica-set harness.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const SaleProposal = require('../models/SaleProposal');
const Approval = require('../models/Approval');
const StockAllocation = require('../models/StockAllocation');
const Item = require('../models/Item');
const AuditLog = require('../models/AuditLog');

let app;
let adminToken;
let salesToken;
let approverToken;
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@propdelwf.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@propdelwf.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@propdelwf.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@propdelwf.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@propdelwf.com', password: 'ApproverPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'PropDel Owner', phone: '9123460002' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'PropDel Buyer', phone: '9123460003' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function createDraft(price = 5000) {
  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `PropDel Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  const itemId = itemRes.body.data._id;
  const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: price });
  return { proposalId: draft.body.data._id, itemId };
}

const del = (id, token, reason) => request(app).delete(`/api/sale-proposals/${id}`).set('Authorization', `Bearer ${token}`).send(reason === undefined ? {} : { reason });

describe('Authorization', () => {
  test('Admin can delete an eligible (never-submitted Draft) proposal, with a confirming reason, and it is truly gone', async () => {
    const { proposalId } = await createDraft();
    const res = await del(proposalId, adminToken, 'created by mistake');
    expect(res.status).toBe(200);
    expect(await SaleProposal.findById(proposalId)).toBeNull();
  });

  test('Sales/Buyer Manager (not granted by default) cannot delete (403), and the proposal survives', async () => {
    const { proposalId } = await createDraft();
    const res = await del(proposalId, salesToken, 'trying anyway');
    expect(res.status).toBe(403);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
  });

  test('a reason is mandatory (400), and the proposal survives', async () => {
    const { proposalId } = await createDraft();
    const noBody = await del(proposalId, adminToken, undefined);
    expect(noBody.status).toBe(400);
    const blank = await del(proposalId, adminToken, '   ');
    expect(blank.status).toBe(400);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
  });

  test('deleting an already-deleted proposal is a safe 404, not a crash', async () => {
    const { proposalId } = await createDraft();
    const first = await del(proposalId, adminToken, 'first delete');
    expect(first.status).toBe(200);
    const second = await del(proposalId, adminToken, 'second delete attempt');
    expect(second.status).toBe(404);
  });

  test('GET /api/permissions/mine reports saleProposals.singleDelete true for Admin, false for Sales/Buyer Manager', async () => {
    const adminPerms = await request(app).get('/api/permissions/mine').set('Authorization', `Bearer ${adminToken}`);
    expect(adminPerms.body.data.find((m) => m.module === 'saleProposals').singleDelete).toBe(true);
    const salesPerms = await request(app).get('/api/permissions/mine').set('Authorization', `Bearer ${salesToken}`);
    expect(salesPerms.body.data.find((m) => m.module === 'saleProposals').singleDelete).toBe(false);
  });
});

describe('Dependency restrictions - nothing is ever orphaned or partially deleted', () => {
  // Leaving Draft is the real eligibility gate (see deleteProposal's own
  // comment) - every one of these is rejected by that status check before
  // the dependency checks are even reached, and in each case the
  // dependent record it would otherwise orphan survives untouched.
  test('a Submitted proposal cannot be deleted (409: no longer Draft), and nothing it holds is touched', async () => {
    const { proposalId } = await createDraft(5100);
    const submitted = await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    expect(submitted.status).toBe(200);

    const res = await del(proposalId, adminToken, 'no longer draft');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/draft/i);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
  });

  test('a Cancelled proposal that was ever submitted still cannot be deleted (409: no longer Draft)', async () => {
    const { proposalId } = await createDraft(5200);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const cancelled = await request(app).post(`/api/sale-proposals/${proposalId}/cancel`).set('Authorization', `Bearer ${salesToken}`);
    expect(cancelled.status).toBe(200);

    const res = await del(proposalId, adminToken, 'cancelled, but was never a draft-only proposal');
    expect(res.status).toBe(409);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
  });

  test('a proposal that reached Approval Pending (has an Approval decision record) cannot be deleted (409), and the Approval survives unchanged', async () => {
    const { proposalId } = await createDraft(5300);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const submittedForApproval = await request(app).post(`/api/sale-proposals/${proposalId}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    expect(submittedForApproval.status).toBe(201);
    const approval = await Approval.findOne({ saleProposal: proposalId });
    expect(approval).toBeTruthy();

    const res = await del(proposalId, adminToken, 'has an approval record');
    expect(res.status).toBe(409);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
    expect(await Approval.findById(approval._id)).toBeTruthy();
  });

  test('a Converted proposal (has an Invoice) cannot be deleted (409), and the Invoice survives unchanged', async () => {
    const { proposalId } = await createDraft(5400);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const submittedForApproval = await request(app).post(`/api/sale-proposals/${proposalId}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submittedForApproval.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
    expect(invoice.status).toBe(201);

    const res = await del(proposalId, adminToken, 'has an invoice');
    expect(res.status).toBe(409);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();

    const Invoice = require('../models/Invoice');
    expect(await Invoice.findById(invoice.body.data._id)).toBeTruthy();
  });

  test('a Rejected proposal still cannot be deleted - its Approval decision must never be orphaned', async () => {
    const { proposalId } = await createDraft(5500);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const submittedForApproval = await request(app).post(`/api/sale-proposals/${proposalId}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    const decision = await request(app).post(`/api/approvals/${submittedForApproval.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Rejected', remarks: 'not a good fit' });
    expect(decision.status).toBe(200);

    const res = await del(proposalId, adminToken, 'rejected proposal');
    expect(res.status).toBe(409);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
  });

  test('a Batch-item proposal (has a real active Stock Allocation) is also blocked by the Draft-only gate before the allocation is even checked', async () => {
    const itemRes = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `PropDel Batch Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 100, trackingType: 'Batch', quantity: 5, length: 1, width: 1, height: 1, condition: 'Good' });
    const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemRes.body.data._id, buyer: buyerId, proposedPrice: 500, quantity: 2 });
    const proposalId = draft.body.data._id;
    const submitted = await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    expect(submitted.status).toBe(200);
    const allocation = await StockAllocation.findOne({ saleProposal: proposalId });
    expect(allocation).toBeTruthy();

    const res = await del(proposalId, adminToken, 'batch item, has a real allocation');
    expect(res.status).toBe(409);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
    expect(await StockAllocation.findById(allocation._id)).toBeTruthy();
  });
});

describe('Cancel and Delete remain completely independent', () => {
  test('Cancel on a Draft still works normally after a Delete has happened elsewhere, and does not itself unlock deletion', async () => {
    const { proposalId: deletedId } = await createDraft(5600);
    await del(deletedId, adminToken, 'unrelated delete');

    const { proposalId } = await createDraft(5610);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const cancelled = await request(app).post(`/api/sale-proposals/${proposalId}/cancel`).set('Authorization', `Bearer ${salesToken}`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('Cancelled');

    // Even now that it is Cancelled, delete is still blocked (it was ever submitted).
    const res = await del(proposalId, adminToken, 'still has an allocation record');
    expect(res.status).toBe(409);
  });

  test('a Draft cancelled while still a Draft (never submitted) is still blocked - Cancel itself always leaves Draft, so only an un-cancelled Draft is ever deletable', async () => {
    const { proposalId } = await createDraft(5700);
    const cancelled = await request(app).post(`/api/sale-proposals/${proposalId}/cancel`).set('Authorization', `Bearer ${salesToken}`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('Cancelled');

    const res = await del(proposalId, adminToken, 'cancelled draft, never submitted');
    expect(res.status).toBe(409);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
  });

  test('an un-cancelled, un-submitted Draft is the one case that is always deletable', async () => {
    const { proposalId } = await createDraft(5710);
    const res = await del(proposalId, adminToken, 'still a plain draft');
    expect(res.status).toBe(200);
    expect(await SaleProposal.findById(proposalId)).toBeNull();
  });
});

// Enhanced Converted-proposal path: dependency audit + safe stock
// reversal before delete. In this codebase's current data model, a
// genuinely Converted proposal ALWAYS has an Invoice (both places that
// ever set status to 'Converted' do so in the same transaction as
// creating one - see deleteProposal's own comment), so these two
// scenarios exercise the reversal code the only way it is actually
// reachable: a proposal forced to 'Converted' directly in the database,
// with no Invoice ever created - simulating the one case the dependency
// audit is written generally (not hardcoded on status) to still handle
// correctly and safely.
describe('Converted proposal - dependency audit and safe stock reversal', () => {
  test('a Converted Serialized-item proposal with no real dependents is deleted, and the Item is correctly restored to Available for Sale', async () => {
    const { proposalId, itemId } = await createDraft(5800);
    const submitted = await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    expect(submitted.status).toBe(200);
    const itemBeforeDelete = await Item.findById(itemId);
    expect(itemBeforeDelete.status).toBe('Sale Proposed');

    await SaleProposal.updateOne({ _id: proposalId }, { status: 'Converted' });

    const res = await del(proposalId, adminToken, 'converted, but genuinely no invoice exists');
    expect(res.status).toBe(200);
    expect(await SaleProposal.findById(proposalId)).toBeNull();

    const itemAfter = await Item.findById(itemId);
    expect(itemAfter.status).toBe('Available for Sale');
    expect(itemAfter.statusHistory.some((h) => h.to === 'Available for Sale' && h.remarks.includes('permanently deleted'))).toBe(true);
  });

  test('a Converted Batch-item proposal with no real dependents is deleted, restores only the allocated quantity, deletes the now-redundant allocation row, and keeps the reversal audited', async () => {
    const itemRes = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `PropDel Converted Batch ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 100, trackingType: 'Batch', quantity: 5, length: 1, width: 1, height: 1, condition: 'Good' });
    const itemId = itemRes.body.data._id;
    const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 500, quantity: 2 });
    const proposalId = draft.body.data._id;
    const submitted = await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    expect(submitted.status).toBe(200);

    const itemAfterAllocation = await Item.findById(itemId);
    expect(itemAfterAllocation.quantity).toBe(3); // 5 - 2 allocated
    const allocation = await StockAllocation.findOne({ saleProposal: proposalId });
    expect(allocation.status).toBe('Active');
    expect(allocation.quantity).toBe(2);

    await SaleProposal.updateOne({ _id: proposalId }, { status: 'Converted' });

    const res = await del(proposalId, adminToken, 'converted batch proposal, genuinely no invoice exists');
    expect(res.status).toBe(200);
    expect(await SaleProposal.findById(proposalId)).toBeNull();

    // Only the allocated 2 units are restored - not the full original 5.
    const itemAfterDelete = await Item.findById(itemId);
    expect(itemAfterDelete.quantity).toBe(5);

    // The allocation row itself is removed (it would otherwise orphan a
    // reference to the now-deleted proposal) - but its reversal is still
    // permanently audited.
    expect(await StockAllocation.findById(allocation._id)).toBeNull();
    const reversalAudit = await AuditLog.findOne({ entityType: 'SaleProposal', entityId: proposalId, action: 'STOCK_ALLOCATION_REVERSED' });
    expect(reversalAudit).toBeTruthy();
    const deleteAudit = await AuditLog.findOne({ entityType: 'SaleProposal', entityId: proposalId, action: 'DELETE' });
    expect(deleteAudit).toBeTruthy();
  });

  test('a Converted proposal with a real Invoice is still blocked (409), and the message names the invoice', async () => {
    const { proposalId } = await createDraft(5900);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const submittedForApproval = await request(app).post(`/api/sale-proposals/${proposalId}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submittedForApproval.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
    expect(invoice.status).toBe(201);
    expect(invoice.body.data.status).toBe('Active');

    const res = await del(proposalId, adminToken, 'has a real invoice');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/invoice/i);
  });

  test('a Converted proposal with a Dispatch is blocked (409), and the message names the dispatch', async () => {
    const { proposalId } = await createDraft(5910);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const submittedForApproval = await request(app).post(`/api/sale-proposals/${proposalId}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submittedForApproval.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
    const dispatch = await request(app)
      .post('/api/dispatches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ saleProposal: proposalId, deliveryAddress: '123 PropDel St', deliveryContactName: 'Contact', deliveryContactPhone: '9000000097' });
    expect(dispatch.status).toBe(201);

    const res = await del(proposalId, adminToken, 'has a dispatch');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/dispatch/i);
  });

  test('a Converted proposal with a Settlement is blocked (409), and the message names the settlement', async () => {
    const { proposalId } = await createDraft(5920);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const submittedForApproval = await request(app).post(`/api/sale-proposals/${proposalId}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submittedForApproval.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
    await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
    const settlement = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });
    expect(settlement.status).toBe(201);

    const res = await del(proposalId, adminToken, 'has a settlement');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/settlement/i);
  });

  test('duplicate deletion of the same Converted proposal is a safe 404, never a double stock restoration', async () => {
    const { proposalId, itemId } = await createDraft(5930);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    await SaleProposal.updateOne({ _id: proposalId }, { status: 'Converted' });

    const first = await del(proposalId, adminToken, 'first delete');
    expect(first.status).toBe(200);
    const itemAfterFirst = await Item.findById(itemId);
    expect(itemAfterFirst.status).toBe('Available for Sale');

    const second = await del(proposalId, adminToken, 'second delete attempt');
    expect(second.status).toBe(404);

    // Nothing further changed - the item was not touched a second time.
    const itemAfterSecond = await Item.findById(itemId);
    expect(itemAfterSecond.status).toBe('Available for Sale');
    expect(itemAfterSecond.updatedAt.getTime()).toBe(itemAfterFirst.updatedAt.getTime());
  });

  test('a Converted proposal that reached Approval Pending (has an Approval record) is still blocked, even with no Invoice', async () => {
    const { proposalId } = await createDraft(5940);
    await request(app).post(`/api/sale-proposals/${proposalId}/submit`).set('Authorization', `Bearer ${salesToken}`);
    const submittedForApproval = await request(app).post(`/api/sale-proposals/${proposalId}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    expect(submittedForApproval.status).toBe(201);
    // Forced to 'Converted' WITHOUT ever being approved/invoiced - the
    // Approval record from submission alone must still block it.
    await SaleProposal.updateOne({ _id: proposalId }, { status: 'Converted' });

    const res = await del(proposalId, adminToken, 'has an approval record, no invoice');
    expect(res.status).toBe(409);
    expect(await SaleProposal.findById(proposalId)).toBeTruthy();
  });
});
