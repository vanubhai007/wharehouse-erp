const request = require('supertest');
// Phase INV-C: SaleProposal creation/submission/cancellation now uses a
// transaction (stock allocation), so this needs the replica-set-backed
// harness, not plain testUtils.js.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const Item = require('../models/Item');

let app;
let adminToken;
let salesToken;
let approverToken;
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@draftwf.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@draftwf.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@draftwf.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@draftwf.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@draftwf.com', password: 'ApproverPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Draft Owner', phone: '9123450002' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Draft Buyer', phone: '9123450003' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function createAvailableItem(purchaseCost = 1000) {
  const res = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `Draft Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost });
  await Item.updateOne({ _id: res.body.data._id }, { status: 'Available for Sale' });
  return res.body.data._id;
}

test('creating a Draft does not lock the item - it stays Available for Sale', async () => {
  const itemId = await createAvailableItem();
  const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000 });
  expect(draft.status).toBe(201);
  expect(draft.body.data.status).toBe('Draft');

  const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(item.body.data.status).toBe('Available for Sale');
});

test('a Draft can be edited while still a Draft, recomputing the margin', async () => {
  const itemId = await createAvailableItem(1000);
  const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000 });
  const firstMargin = draft.body.data.marginAmount;

  const updated = await request(app).put(`/api/sale-proposals/${draft.body.data._id}`).set('Authorization', `Bearer ${salesToken}`).send({ proposedPrice: 8000 });
  expect(updated.status).toBe(200);
  expect(updated.body.data.proposedPrice).toBe(8000);
  expect(updated.body.data.marginAmount).not.toBe(firstMargin);
  expect(updated.body.data.status).toBe('Draft');
});

test('submitting a Draft locks the item and moves status to Submitted, with a freshly computed snapshot', async () => {
  const itemId = await createAvailableItem(1000);
  const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000 });

  const submitted = await request(app).post(`/api/sale-proposals/${draft.body.data._id}/submit`).set('Authorization', `Bearer ${salesToken}`);
  expect(submitted.status).toBe(200);
  expect(submitted.body.data.status).toBe('Submitted');
  expect(submitted.body.data.costSnapshot.baseCost).toBe(1000);

  const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(item.body.data.status).toBe('Sale Proposed');
});

test('editing a Draft after it has been submitted is rejected', async () => {
  const itemId = await createAvailableItem();
  const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000 });
  await request(app).post(`/api/sale-proposals/${draft.body.data._id}/submit`).set('Authorization', `Bearer ${salesToken}`);

  const res = await request(app).put(`/api/sale-proposals/${draft.body.data._id}`).set('Authorization', `Bearer ${salesToken}`).send({ proposedPrice: 9000 });
  expect(res.status).toBe(409);
});

test('two drafts can exist for the same item, but only the first to submit succeeds - the second is safely rejected', async () => {
  const itemId = await createAvailableItem();
  const draftA = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000 });
  const draftB = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5500 });
  expect(draftA.status).toBe(201);
  expect(draftB.status).toBe(201);

  const submitA = await request(app).post(`/api/sale-proposals/${draftA.body.data._id}/submit`).set('Authorization', `Bearer ${salesToken}`);
  expect(submitA.status).toBe(200);

  const submitB = await request(app).post(`/api/sale-proposals/${draftB.body.data._id}/submit`).set('Authorization', `Bearer ${salesToken}`);
  expect(submitB.status).toBe(409);
});

test('cancelling a losing Draft never touches the item, which is correctly locked by the other proposal', async () => {
  const itemId = await createAvailableItem();
  const draftA = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000 });
  const draftB = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5500 });
  await request(app).post(`/api/sale-proposals/${draftA.body.data._id}/submit`).set('Authorization', `Bearer ${salesToken}`);

  const cancelB = await request(app).post(`/api/sale-proposals/${draftB.body.data._id}/cancel`).set('Authorization', `Bearer ${salesToken}`);
  expect(cancelB.status).toBe(200);
  expect(cancelB.body.data.status).toBe('Cancelled');

  // The item must still show Sale Proposed (locked by draftA), not reverted
  // to Available for Sale by cancelling the unrelated losing draft.
  const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(item.body.data.status).toBe('Sale Proposed');
});

test('cancelling a real (non-draft) proposal still reverts the item, exactly as before (regression)', async () => {
  const itemId = await createAvailableItem();
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 4000 });
  expect(proposal.body.data.status).toBe('Submitted');

  const cancel = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/cancel`).set('Authorization', `Bearer ${salesToken}`);
  expect(cancel.status).toBe(200);

  const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(item.body.data.status).toBe('Available for Sale');
});

test('a submitted Draft can continue through the full existing approval -> invoice lifecycle unaffected', async () => {
  const itemId = await createAvailableItem();
  const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 6000 });
  await request(app).post(`/api/sale-proposals/${draft.body.data._id}/submit`).set('Authorization', `Bearer ${salesToken}`);

  const submittedForApproval = await request(app).post(`/api/sale-proposals/${draft.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  expect(submittedForApproval.status).toBe(201);

  const decided = await request(app)
    .post(`/api/approvals/${submittedForApproval.body.data.approval._id}/decide`)
    .set('Authorization', `Bearer ${approverToken}`)
    .send({ decision: 'Approved', remarks: 'ok' });
  expect(decided.status).toBe(200);

  const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: draft.body.data._id });
  expect(invoice.status).toBe(201);
});
