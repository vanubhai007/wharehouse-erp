const request = require('supertest');
// Phase INV-C: SaleProposal creation/submission/cancellation now uses a
// transaction (stock allocation), so this needs the replica-set-backed
// harness, not plain testUtils.js.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const SalesInquiry = require('../models/SalesInquiry');
const Item = require('../models/Item');

let app;
let adminToken;
let salesToken;
let approverToken;
let staffToken;
let customerId;
let buyerId;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phasec.com', password: 'AdminPass123', role: 'Admin' });
  const adminLogin = await request(app).post('/api/auth/login').send({ email: 'admin@phasec.com', password: 'AdminPass123' });
  adminToken = adminLogin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@phasec.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@phasec.com', password: 'SalesPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@phasec.com', password: 'ApproverPass123', role: 'Owner/Approver' });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@phasec.com', password: 'ApproverPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@phasec.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@phasec.com', password: 'StaffPass123' })).body.data.token;

  const customerRes = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase C Owner', phone: '9500000001' });
  customerId = customerRes.body.data._id;

  const buyerRes = await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Phase C Buyer', phone: '9500000002' });
  buyerId = buyerRes.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

// A fresh item now starts 'Available for Sale' immediately (the model's
// own default - see Item.js), so to exercise the genuine
// changeStatus-into-'Available for Sale' trigger (the SAME call site
// creation itself now also hits) a test first needs to move the item AWAY
// from availability - the one-step-back correction path in
// utils/statusTransition.js, restricted to Admin/Warehouse Manager.
async function moveToUnderRefurbishment(mongoId) {
  await request(app).post(`/api/items/${mongoId}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Under Refurbishment' });
}

// Phase INV-D: matching is now Name+Category+Brand+Size, not sku/productId
// equality - the inquiry's productName must equal the exact item name it
// is meant to match (every item in this file already has its own unique
// name per test); category/brand/size are fixed, shared values consistent
// across every item created in this file.
async function createWaitingInquiry(itemName) {
  const suffix = uniqueSuffix();
  const res = await request(app)
    .post('/api/sales-inquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      contactName: 'Waiting Customer', phone: `9${suffix}`.slice(0, 10), productName: itemName,
      category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1,
    });
  await request(app)
    .post(`/api/sales-inquiries/${res.body.data._id}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'Waiting for Stock' });
  return res.body.data._id;
}

// 1. A freshly created item starts 'Available for Sale' immediately, so
// item creation IS now the Lead-to-Stock trigger point (the same guarded
// call site changeStatus uses, covered separately by test #2 below) -
// verified here end-to-end, including the matchType/inquiry-status
// assertions test #2 does not check.
test('a freshly created item is immediately Available for Sale and triggers matching right away', async () => {
  const suffix = uniqueSuffix();
  const itemName = `Trigger Item ${suffix}`;
  const inquiryId = await createWaitingInquiry(itemName);

  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 1000 });
  expect(itemRes.status).toBe(201);
  expect(itemRes.body.data.status).toBe('Available for Sale');

  const alerts = await StockAvailabilityAlert.find({ inquiry: inquiryId });
  expect(alerts.length).toBe(1);
  expect(alerts[0].matchType).toBe('Flexible');

  const refreshed = await SalesInquiry.findById(inquiryId);
  expect(refreshed.status).toBe('Newly Available');
});

// 2. changeStatus transition into Available for Sale triggers matching
// (the "stock returns to the pool after refurbishment" case - creation's
// own trigger, covered by test #1, is a different call to the same guard).
test('changeStatus transitioning an item back into Available for Sale triggers matching', async () => {
  const suffix = uniqueSuffix();
  const itemName = `Status Trigger Item ${suffix}`;

  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 1000 }); // starts Available for Sale; no inquiry exists yet, so creation's own trigger is a no-op here
  const mongoId = itemRes.body.data._id;

  await moveToUnderRefurbishment(mongoId);

  // Inquiry created only now, while the item is away from availability.
  const inquiryId = await createWaitingInquiry(itemName);

  let alerts = await StockAvailabilityAlert.find({ inquiry: inquiryId });
  expect(alerts.length).toBe(0); // no trigger yet - not Available for Sale

  await request(app).post(`/api/items/${mongoId}/status`).set('Authorization', `Bearer ${staffToken}`).send({ status: 'Available for Sale' });

  alerts = await StockAvailabilityAlert.find({ inquiry: inquiryId });
  expect(alerts.length).toBe(1);
});

// 3. Transition AWAY from Available for Sale never triggers matching.
test('proposing a sale (leaving Available for Sale) never triggers a new alert', async () => {
  const suffix = uniqueSuffix();
  const itemName = `Away Trigger Item ${suffix}`;
  const inquiryId = await createWaitingInquiry(itemName);

  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 1000 });
  const mongoId = itemRes.body.data._id;

  const initialAlerts = await StockAvailabilityAlert.find({ inquiry: inquiryId });
  expect(initialAlerts.length).toBe(1); // from creation's own trigger - the item starts Available for Sale

  const proposalRes = await request(app)
    .post('/api/sale-proposals')
    .set('Authorization', `Bearer ${salesToken}`)
    .send({ item: mongoId, buyer: buyerId, proposedPrice: 1500 });
  expect(proposalRes.status).toBe(201);

  const afterProposalAlerts = await StockAvailabilityAlert.find({ inquiry: inquiryId });
  expect(afterProposalAlerts.length).toBe(1); // unchanged - no new alert from leaving availability
});

// 4. Proposal cancellation trigger.
test('cancelling a sale proposal returns the item to Available for Sale and triggers matching', async () => {
  const suffix = uniqueSuffix();
  const itemName = `Cancel Trigger Item ${suffix}`;

  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: itemName, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 1000 });
  const mongoId = itemRes.body.data._id; // already Available for Sale by default; explicit write below is a harmless no-op kept for clarity

  await Item.updateOne({ _id: mongoId }, { status: 'Available for Sale' });

  const proposalRes = await request(app)
    .post('/api/sale-proposals')
    .set('Authorization', `Bearer ${salesToken}`)
    .send({ item: mongoId, buyer: buyerId, proposedPrice: 1500 });
  const proposalId = proposalRes.body.data._id;

  // Inquiry created AFTER the item already left availability - it only gets
  // matched once the cancellation returns the item to the pool.
  const inquiryId = await createWaitingInquiry(itemName);

  const cancelRes = await request(app)
    .post(`/api/sale-proposals/${proposalId}/cancel`)
    .set('Authorization', `Bearer ${salesToken}`);
  expect(cancelRes.status).toBe(200);

  const alerts = await StockAvailabilityAlert.find({ inquiry: inquiryId });
  expect(alerts.length).toBe(1);
});

// 5. Approval rejection trigger; 6. Approval acceptance never triggers.
test('owner rejection returns the item to Available for Sale and triggers matching; approval does not', async () => {
  const suffix = uniqueSuffix();
  const itemNameRejected = `Reject Trigger Item ${suffix}`;
  const itemNameApproved = `Approve Trigger Item ${suffix}`;

  const rejectedItemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: itemNameRejected, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 1000 });
  const approvedItemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: itemNameApproved, category: 'Electronics', brand: 'Generic', length: 1, width: 1, height: 1, owner: customerId, purchaseCost: 1000 });
  // Already Available for Sale by default; explicit writes below are harmless no-ops kept for clarity.
  await Item.updateOne({ _id: rejectedItemRes.body.data._id }, { status: 'Available for Sale' });
  await Item.updateOne({ _id: approvedItemRes.body.data._id }, { status: 'Available for Sale' });

  const rejectedProposal = await request(app)
    .post('/api/sale-proposals')
    .set('Authorization', `Bearer ${salesToken}`)
    .send({ item: rejectedItemRes.body.data._id, buyer: buyerId, proposedPrice: 1500 });
  const approvedProposal = await request(app)
    .post('/api/sale-proposals')
    .set('Authorization', `Bearer ${salesToken}`)
    .send({ item: approvedItemRes.body.data._id, buyer: buyerId, proposedPrice: 1500 });

  const rejectedSubmit = await request(app).post(`/api/sale-proposals/${rejectedProposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  const approvedSubmit = await request(app).post(`/api/sale-proposals/${approvedProposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);

  // Inquiries created only now, while both items are locked in Sale Proposed / Approval Pending.
  const rejectedInquiryId = await createWaitingInquiry(itemNameRejected);
  const approvedInquiryId = await createWaitingInquiry(itemNameApproved);

  await request(app)
    .post(`/api/approvals/${rejectedSubmit.body.data.approval._id}/decide`)
    .set('Authorization', `Bearer ${approverToken}`)
    .send({ decision: 'Rejected', remarks: 'Not suitable' });

  await request(app)
    .post(`/api/approvals/${approvedSubmit.body.data.approval._id}/decide`)
    .set('Authorization', `Bearer ${approverToken}`)
    .send({ decision: 'Approved', remarks: 'Fine' });

  const rejectedAlerts = await StockAvailabilityAlert.find({ inquiry: rejectedInquiryId });
  expect(rejectedAlerts.length).toBe(1); // rejection returned stock to the pool -> matched

  const approvedAlerts = await StockAvailabilityAlert.find({ inquiry: approvedInquiryId });
  expect(approvedAlerts.length).toBe(0); // approval moves the item further away from availability -> never matched
});

// 7. A matching-engine failure must never break the triggering workflow.
// `stockMatchService.triggerStockRecheck` is called identically from both
// createItem and changeStatus - a fresh item now reaches it directly at
// creation (it starts 'Available for Sale' immediately), so this exercises
// the guard right there instead of via a separate status-change call.
test('a matching-engine failure never blocks or breaks item creation itself', async () => {
  const stockMatchService = require('../services/stockMatchService');
  const spy = jest.spyOn(stockMatchService, 'recheckForItem').mockImplementation(() => {
    throw new Error('simulated matching engine failure');
  });

  const suffix = uniqueSuffix();
  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ sku: `ITM-C-FAIL-${suffix}`, name: 'Failure Item', category: 'Electronics', owner: customerId, purchaseCost: 1000 });

  expect(itemRes.status).toBe(201);
  expect(itemRes.body.data.status).toBe('Available for Sale');

  spy.mockRestore();
});
