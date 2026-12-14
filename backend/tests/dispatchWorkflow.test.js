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

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@dispatchwf.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@dispatchwf.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@dispatchwf.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@dispatchwf.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@dispatchwf.com', password: 'ApproverPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Dispatch Owner', phone: '9123450004' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Dispatch Buyer', phone: '9123450005' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function createDispatchReadyProposal(price = 5000) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `Dispatch Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved', remarks: 'ok' });
  await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  return proposal.body.data._id;
}

async function createDispatch(proposalId) {
  const res = await request(app)
    .post('/api/dispatches')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ saleProposal: proposalId, deliveryAddress: '123 Buyer Street' });
  return res.body.data;
}

test('full lifecycle: Pending -> Scheduled -> Dispatched -> Delivered -> Closed', async () => {
  const proposalId = await createDispatchReadyProposal();
  const dispatch = await createDispatch(proposalId);
  expect(dispatch.status).toBe('Pending');

  const scheduled = await request(app)
    .post(`/api/dispatches/${dispatch._id}/schedule`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ transporterName: 'BlueDart', trackingReference: 'BD123' });
  expect(scheduled.status).toBe(200);
  expect(scheduled.body.data.status).toBe('Scheduled');
  expect(scheduled.body.data.transporterName).toBe('BlueDart');

  const dispatched = await request(app).post(`/api/dispatches/${dispatch._id}/dispatch`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(dispatched.status).toBe(200);
  expect(dispatched.body.data.status).toBe('Dispatched');

  // Delivered must now be a real, observable, persisted state (not
  // immediately overwritten to Closed in the same request).
  const delivered = await request(app).post(`/api/dispatches/${dispatch._id}/confirm-delivery`).set('Authorization', `Bearer ${adminToken}`);
  expect(delivered.status).toBe(200);
  expect(delivered.body.data.status).toBe('Delivered');

  const refetched = await request(app).get(`/api/dispatches/${dispatch._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(refetched.body.data.status).toBe('Delivered');

  const closed = await request(app).post(`/api/dispatches/${dispatch._id}/close`).set('Authorization', `Bearer ${adminToken}`);
  expect(closed.status).toBe(200);
  expect(closed.body.data.status).toBe('Closed');
});

test('the Item itself still moves straight to Closed on delivery confirmation, unaffected by the Dispatch change', async () => {
  const proposalId = await createDispatchReadyProposal();
  const dispatch = await createDispatch(proposalId);
  await request(app).post(`/api/dispatches/${dispatch._id}/dispatch`).set('Authorization', `Bearer ${adminToken}`).send({});
  await request(app).post(`/api/dispatches/${dispatch._id}/confirm-delivery`).set('Authorization', `Bearer ${adminToken}`);

  const proposal = await request(app).get(`/api/sale-proposals/${proposalId}`).set('Authorization', `Bearer ${adminToken}`);
  const item = await request(app).get(`/api/items/${proposal.body.data.proposal.item._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(item.body.data.status).toBe('Closed');
});

test('marking dispatched directly from Pending still works - scheduling remains optional (preserved behavior)', async () => {
  const proposalId = await createDispatchReadyProposal();
  const dispatch = await createDispatch(proposalId);
  const res = await request(app).post(`/api/dispatches/${dispatch._id}/dispatch`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Dispatched');
});

test('scheduling is rejected unless the dispatch is Pending', async () => {
  const proposalId = await createDispatchReadyProposal();
  const dispatch = await createDispatch(proposalId);
  await request(app).post(`/api/dispatches/${dispatch._id}/dispatch`).set('Authorization', `Bearer ${adminToken}`).send({});

  const res = await request(app).post(`/api/dispatches/${dispatch._id}/schedule`).set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(409);
});

test('closing is rejected unless the dispatch is Delivered', async () => {
  const proposalId = await createDispatchReadyProposal();
  const dispatch = await createDispatch(proposalId);
  const res = await request(app).post(`/api/dispatches/${dispatch._id}/close`).set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(409);
});

test('confirming delivery is rejected unless the dispatch has been Dispatched', async () => {
  const proposalId = await createDispatchReadyProposal();
  const dispatch = await createDispatch(proposalId);
  const res = await request(app).post(`/api/dispatches/${dispatch._id}/confirm-delivery`).set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(409);
});

test('a delivery-proof file reference can be safely removed by an authorized role', async () => {
  const proposalId = await createDispatchReadyProposal();
  const dispatch = await createDispatch(proposalId);

  const Dispatch = require('../models/Dispatch');
  const doc = await Dispatch.findById(dispatch._id);
  doc.deliveryProof.push({ url: 'https://res.cloudinary.com/demo/image/upload/hrwarehouse/dispatch/test.jpg', publicId: 'hrwarehouse/dispatch/test', originalName: 'test.jpg' });
  await doc.save();
  const fileId = doc.deliveryProof[0]._id.toString();

  const removed = await request(app).delete(`/api/dispatches/${dispatch._id}/proof/${fileId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(removed.status).toBe(200);
  expect(removed.body.data.deliveryProof.find((p) => p._id === fileId)).toBeUndefined();
});

test('a role outside canManage cannot remove a delivery-proof file', async () => {
  const proposalId = await createDispatchReadyProposal();
  const dispatch = await createDispatch(proposalId);

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@dispatchwf.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  const staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@dispatchwf.com', password: 'StaffPass123' })).body.data.token;

  const res = await request(app).delete(`/api/dispatches/${dispatch._id}/proof/000000000000000000000000`).set('Authorization', `Bearer ${staffToken}`);
  expect(res.status).toBe(403);
});

// Regression test for a bug found during audit: an Owner-consolidated
// multi-item (Combined Invoice) proposal is also 'Converted', but it has
// no single Item and its Invoice only links back via the plural
// `saleProposals` array - this ordinary single-item Dispatch endpoint must
// reject it with a clear message, not the misleading "No active invoice
// exists" error it previously fell through to.
test('creating an ordinary Dispatch for a multi-item (Combined Invoice) proposal is rejected with a clear message', async () => {
  const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: `Combined Dispatch Reject Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({ buyer: buyerId, items: [{ item: item.body.data._id, proposedPrice: 1000 }] });
  expect(invoiceRes.status).toBe(201);
  const groupProposalId = invoiceRes.body.data.saleProposals[0];

  const res = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: groupProposalId, deliveryAddress: '123 Buyer Street' });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/Combined Dispatch/i);
});
