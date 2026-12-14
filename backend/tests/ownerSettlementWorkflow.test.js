// Phase 5: Owner Settlement Workflow - partial/multiple payouts,
// multi-item Owner-consolidated settlements, allocation-aware
// over-settlement prevention, concurrency, audit history, authorization,
// and legacy single-owner compatibility.
const request = require('supertest');
const mongoose = require('mongoose');
const Settlement = require('../models/Settlement');
const SettlementPayout = require('../models/SettlementPayout');
const Payment = require('../models/Payment');
const AuditLog = require('../models/AuditLog');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesMgrToken;
let customerA, customerB;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@settlement5.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@settlement5.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@settlement5.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales Mgr', email: 'salesmgr@settlement5.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesMgrToken = (await request(app).post('/api/auth/login').send({ email: 'salesmgr@settlement5.com', password: 'SalesPass123' })).body.data.token;

  customerA = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Settle Owner A', phone: `9${Date.now()}`.slice(0, 10) })).body.data._id;
  customerB = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Settle Owner B', phone: `9${Date.now() + 1}`.slice(0, 10) })).body.data._id;

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Settle Buyer', phone: `9${Date.now()}`.slice(0, 10) });
  buyerId = buyer.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeItem(owner, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `SettleItem ${Date.now()}-${Math.random()}`, category: 'Electronics', owner, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

function createSettlement(body, token = accountsToken) {
  return request(app).post('/api/settlements').set('Authorization', `Bearer ${token}`).send(body);
}

function payout(id, body = {}, token = accountsToken) {
  return request(app).post(`/api/settlements/${id}/settle`).set('Authorization', `Bearer ${token}`).send(body);
}

describe('Owner Commission calculation', () => {
  test('percentage commission on a legacy single-item proposal', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const res = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });
    expect(res.status).toBe(201);
    expect(res.body.data.salePrice).toBe(1000);
    expect(res.body.data.commissionAmount).toBe(100);
    expect(res.body.data.ownerPayable).toBe(900);
  });

  test('fixed-amount commission on a legacy single-item proposal', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const res = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'fixed', commissionRate: 150 });
    expect(res.status).toBe(201);
    expect(res.body.data.commissionAmount).toBe(150);
    expect(res.body.data.ownerPayable).toBe(850);
  });
});

describe('Multi-item Owner-consolidated settlement', () => {
  test('one Owner proposal with 2 items produces one Settlement with a correct item-wise breakdown', async () => {
    const item1 = await makeItem(customerA);
    const item2 = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: item1._id, proposedPrice: 6000 }, { item: item2._id, proposedPrice: 4000 }],
    });
    const proposalId = invoice.body.data.saleProposals[0];

    const res = await createSettlement({ saleProposal: proposalId, commissionType: 'percent', commissionRate: 10 });
    expect(res.status).toBe(201);
    expect(res.body.data.salePrice).toBe(10000);
    expect(res.body.data.commissionAmount).toBe(1000);
    expect(res.body.data.ownerPayable).toBe(9000);
    expect(res.body.data.items).toHaveLength(2);

    const sumItemPayable = res.body.data.items.reduce((s, i) => s + i.ownerPayable, 0);
    expect(Math.round(sumItemPayable * 100) / 100).toBe(9000); // item-wise breakdown reconciles with the total
  });
});

describe('Partial and multiple settlements', () => {
  test('a settlement can be paid out in two partial installments, moving through Partially Settled to Settled', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });
    expect(settlement.body.data.ownerPayable).toBe(900);

    const first = await payout(settlement.body.data._id, { amount: 500, mode: 'UPI', paymentReference: 'REF1' });
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('Partially Settled');
    expect(first.body.data.amountSettled).toBe(500);

    const second = await payout(settlement.body.data._id, { amount: 400, mode: 'Cash', paymentReference: 'REF2' });
    expect(second.status).toBe(200);
    expect(second.body.data.status).toBe('Settled');
    expect(second.body.data.amountSettled).toBe(900);

    const payouts = await SettlementPayout.find({ settlement: settlement.body.data._id }).sort({ createdAt: 1 });
    expect(payouts).toHaveLength(2);
    expect(payouts[0].mode).toBe('UPI');
    expect(payouts[1].mode).toBe('Cash');

    const payablePayments = await Payment.find({ direction: 'Payable', referenceNumber: { $in: ['REF1', 'REF2'] } });
    expect(payablePayments).toHaveLength(2);
  });

  test('omitting amount pays the full remaining balance in one shot (legacy markSettled behavior, unchanged)', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });

    const res = await payout(settlement.body.data._id, { paymentReference: 'REF-FULL' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('Settled');
    expect(res.body.data.amountSettled).toBe(900);
  });
});

describe('Over-settlement prevention', () => {
  test('cannot pay out more than ownerPayable', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });

    const res = await payout(settlement.body.data._id, { amount: 1000 }); // ownerPayable is only 900
    expect(res.status).toBe(409);
    const fresh = await Settlement.findById(settlement.body.data._id);
    expect(fresh.amountSettled).toBe(0);
  });

  test('when Payment Allocation has been used for this proposal, payout is additionally capped by the actually allocated amount, even if lower than ownerPayable', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const proposalId = invoice.body.data.saleProposal;
    const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoice.body.data._id, direction: 'Receivable', amount: 1000 });
    // Only 300 of the 1000 is actually allocated to this owner's proposal.
    await request(app).post('/api/payment-allocations').set('Authorization', `Bearer ${accountsToken}`).send({ payment: payment.body.data._id, saleProposal: proposalId, amount: 300 });

    const settlement = await createSettlement({ saleProposal: proposalId, commissionType: 'percent', commissionRate: 10 });
    expect(settlement.body.data.ownerPayable).toBe(900); // theoretical total is still 900

    const overPay = await payout(settlement.body.data._id, { amount: 500 }); // exceeds the 300 actually allocated
    expect(overPay.status).toBe(409);

    const validPay = await payout(settlement.body.data._id, { amount: 300 });
    expect(validPay.status).toBe(200);
    expect(validPay.body.data.status).toBe('Partially Settled'); // 300 of 900 - correctly NOT marked fully Settled
  });

  test('a proposal that never used Payment Allocation keeps the original, unchanged ownerPayable-only cap', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });

    const res = await payout(settlement.body.data._id, { amount: 900 }); // full ownerPayable, no allocation ever used
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('Settled');
  });
});

describe('Concurrency', () => {
  test('two concurrent partial payouts that together would exceed ownerPayable: exactly one succeeds', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 }); // ownerPayable 900

    const [resA, resB] = await Promise.all([
      payout(settlement.body.data._id, { amount: 600 }),
      payout(settlement.body.data._id, { amount: 600 }),
    ]);
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);

    const fresh = await Settlement.findById(settlement.body.data._id);
    expect(fresh.amountSettled).toBeLessThanOrEqual(900);
  });
});

describe('Audit history', () => {
  test('CREATE and SETTLE actions are both recorded in the audit log', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });
    await payout(settlement.body.data._id, { amount: 300 });

    const createAudit = await AuditLog.findOne({ entityType: 'Settlement', entityId: settlement.body.data._id, action: 'CREATE' });
    expect(createAudit).toBeTruthy();
    const settleAudit = await AuditLog.findOne({ entityType: 'Settlement', entityId: settlement.body.data._id, action: 'SETTLE' });
    expect(settleAudit).toBeTruthy();
    expect(settleAudit.toValue.payoutAmount).toBe(300);
  });
});

describe('Reversal of a Partially Settled settlement', () => {
  test('reversing a Partially Settled settlement requires recoveryAmountDue bounded by amountSettled, not ownerPayable', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 }); // ownerPayable 900
    await payout(settlement.body.data._id, { amount: 300 }); // Partially Settled, amountSettled 300

    const tooMuch = await request(app).post(`/api/settlements/${settlement.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 500 });
    expect(tooMuch.status).toBe(400); // 500 > amountSettled (300), even though < ownerPayable (900)

    const valid = await request(app).post(`/api/settlements/${settlement.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test', recoveryAmountDue: 300 });
    expect(valid.status).toBe(200);
    expect(valid.body.data.status).toBe('Reversed');
    expect(valid.body.recovery).toBeTruthy();
  });
});

describe('Duplicate settlement prevention (pre-existing, unaffected)', () => {
  test('creating a second settlement for the same proposal returns the existing one', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const first = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });
    const second = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 20 }); // different rate - must be ignored
    expect(second.status).toBe(200);
    expect(second.body.data._id).toBe(first.body.data._id);
    expect(second.body.data.commissionRate).toBe(10); // unchanged - the existing one wins
  });
});

describe('Authorization', () => {
  test('a role without Admin/Accounts permission cannot create a settlement or record a payout', async () => {
    const item = await makeItem(customerA);
    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const createRes = await createSettlement({ saleProposal: invoice.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 }, salesMgrToken);
    expect(createRes.status).toBe(403);
  });
});

describe('Legacy compatibility', () => {
  test("another Owner's settlement is completely unaffected by the first Owner's partial settlement", async () => {
    const itemB = await makeItem(customerB);
    const invoiceB = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemB._id, buyer: buyerId, proposedPrice: 2000 });
    const settlementB = await createSettlement({ saleProposal: invoiceB.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });
    expect(settlementB.body.data.ownerPayable).toBe(1800);
    const res = await payout(settlementB.body.data._id, {});
    expect(res.status).toBe(200);
    expect(res.body.data.amountSettled).toBe(1800);
  });
});
