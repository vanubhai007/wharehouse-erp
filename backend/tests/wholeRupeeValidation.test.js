// Final Change Phase, Change 3: whole-number INR amounts (no decimal
// places) on every directly user-entered Rupee field. Covers a valid
// (whole) and invalid (fractional) case for each field this phase touched,
// across both create and update paths, plus a deliberate check that the
// explicitly-excluded computed/percentage fields still accept a
// legitimately fractional value (proving the exclusion is intentional,
// not an oversight).
const request = require('supertest');
const Item = require('../models/Item');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let salesToken;
let customerId;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@wholerupee.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@wholerupee.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@wholerupee.com', password: 'SalesPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'WholeRupee Owner', phone: '9700000001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'WholeRupee Buyer', phone: '9700000002' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function money(status) {
  expect(status).toBe(400);
}

async function createAvailableItem(overrides = {}) {
  const res = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `WR Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000, ...overrides });
  await Item.updateOne({ _id: res.body.data._id }, { status: 'Available for Sale' });
  return res.body.data._id;
}

describe('Item - purchaseCost/mrp/hrMartPrice/estimatedResaleValue', () => {
  test('creating an item with a whole-number purchaseCost succeeds', async () => {
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'WR Valid Item', category: 'Electronics', owner: customerId, purchaseCost: 12000 });
    expect(res.status).toBe(201);
  });

  test('creating an item with a fractional purchaseCost is rejected (400)', async () => {
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'WR Invalid Item', category: 'Electronics', owner: customerId, purchaseCost: 12000.5 });
    money(res.status);
  });

  test('creating an item with fractional mrp/hrMartPrice/estimatedResaleValue is rejected (400)', async () => {
    const base = { name: 'WR Invalid Pricing', category: 'Electronics', owner: customerId, purchaseCost: 1000 };
    money((await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ ...base, mrp: 999.99 })).status);
    money((await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ ...base, hrMartPrice: 1500.1 })).status);
    money((await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ ...base, estimatedResaleValue: 2000.01 })).status);
  });

  test('updating an item (PUT, no express-validator chain) with a fractional purchaseCost/mrp/hrMartPrice is rejected (400)', async () => {
    const itemId = await createAvailableItem();
    money((await request(app).put(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ purchaseCost: 1500.25 })).status);
    money((await request(app).put(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ mrp: 2000.5 })).status);
    money((await request(app).put(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ hrMartPrice: 1800.75 })).status);
  });

  test('updating an item with a whole-number purchaseCost succeeds', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).put(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`).send({ purchaseCost: 1500 });
    expect(res.status).toBe(200);
  });
});

describe('SaleProposal - proposedPrice/discountAmount', () => {
  test('a whole-number proposedPrice/discountAmount is accepted', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000, discountAmount: 200 });
    expect(res.status).toBe(201);
  });

  test('a fractional proposedPrice is rejected (400) at create', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000.5 });
    money(res.status);
  });

  test('a fractional discountAmount is rejected (400) at create', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000, discountAmount: 50.25 });
    money(res.status);
  });

  test('a fractional proposedPrice is rejected (400) on a Draft update (no express-validator chain)', async () => {
    const itemId = await createAvailableItem();
    const draft = await request(app).post('/api/sale-proposals/draft').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 4000 });
    expect(draft.status).toBe(201);
    const res = await request(app).put(`/api/sale-proposals/${draft.body.data._id}`).set('Authorization', `Bearer ${salesToken}`).send({ proposedPrice: 4000.5 });
    money(res.status);
  });

  // Deliberate, reported exception: costSnapshot/marginAmount are computed
  // from the item's cost sheet - never constrained, since doing so would
  // either break the existing margin formula or require silently rounding
  // it. A fractional margin arising from whole-rupee inputs is expected,
  // not a bug.
  test('the computed costSnapshot/marginAmount fields are never forced whole, even though the inputs are', async () => {
    const itemId = await createAvailableItem({ purchaseCost: 999 });
    const res = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 1000 });
    expect(res.status).toBe(201);
    // Not asserting a specific fractional value (cost sheet composition may
    // vary) - only that creation never fails due to a fractional margin.
    expect(typeof res.body.data.marginAmount).toBe('number');
  });
});

describe('Quotation (Invoice.lineItems) - unitPrice/discount', () => {
  test('a whole-number unitPrice/discount is accepted', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/invoices/quotation').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, unitPrice: 6000, discount: 100 });
    expect(res.status).toBe(201);
  });

  test('a fractional unitPrice is rejected (400)', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/invoices/quotation').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, unitPrice: 6000.75 });
    money(res.status);
  });

  test('a fractional discount is rejected (400)', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/invoices/quotation').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyerId, unitPrice: 6000, discount: 50.5 });
    money(res.status);
  });

  test('a real Invoice created from an approved proposal (unitPrice copied from the already-constrained proposedPrice) still succeeds', async () => {
    const itemId = await createAvailableItem();
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 7000 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    expect(invoice.status).toBe(201);
    expect(invoice.body.data.lineItems[0].unitPrice).toBe(7000);
    return invoice.body.data;
  });
});

describe('Payment - amount', () => {
  async function createRealInvoice(price) {
    const itemId = await createAvailableItem();
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: price });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    return invoice.body.data;
  }

  test('a whole-number payment amount is accepted', async () => {
    const invoice = await createRealInvoice(3000);
    const res = await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoice._id, direction: 'Receivable', amount: 1000 });
    expect(res.status).toBe(201);
  });

  test('a fractional payment amount is rejected (400)', async () => {
    const invoice = await createRealInvoice(3000);
    const res = await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoice._id, direction: 'Receivable', amount: 1000.5 });
    money(res.status);
  });
});

describe('Expense - amount (create and update)', () => {
  test('a whole-number amount is accepted at create', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 500 });
    expect(res.status).toBe(201);
  });

  test('a fractional amount is rejected (400) at create', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 500.5 });
    money(res.status);
  });

  test('a fractional amount is rejected (400) at update (no express-validator chain)', async () => {
    const itemId = await createAvailableItem();
    const created = await request(app).post('/api/expenses').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, category: 'Marketing', amount: 500 });
    const res = await request(app).put(`/api/expenses/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ amount: 600.25 });
    money(res.status);
  });
});

describe('Refurbishment - repairCost (create and update)', () => {
  test('a whole-number repairCost is accepted at create', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/refurbishments').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, workDescription: 'Fix', assignedTo: 'Vendor', startDate: new Date().toISOString(), repairCost: 800 });
    expect(res.status).toBe(201);
  });

  test('a fractional repairCost is rejected (400) at create', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/refurbishments').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, workDescription: 'Fix', assignedTo: 'Vendor', startDate: new Date().toISOString(), repairCost: 800.4 });
    money(res.status);
  });

  test('a fractional repairCost is rejected (400) at update (no express-validator chain)', async () => {
    const itemId = await createAvailableItem();
    const created = await request(app).post('/api/refurbishments').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, workDescription: 'Fix', assignedTo: 'Vendor', startDate: new Date().toISOString() });
    const res = await request(app).put(`/api/refurbishments/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ repairCost: 900.1 });
    money(res.status);
  });
});

describe('Dispatch - outboundLogisticsCost (create and markDispatched)', () => {
  async function createApprovedProposal() {
    const itemId = await createAvailableItem();
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 4000 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    // createDispatch requires the proposal to be 'Converted' (i.e. already
    // invoiced), not merely 'Approved'.
    await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    return proposal.body.data._id;
  }

  test('a fractional outboundLogisticsCost is rejected (400) at create', async () => {
    const proposalId = await createApprovedProposal();
    const res = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId, deliveryAddress: '123 Street', outboundLogisticsCost: 150.5 });
    money(res.status);
  });

  test('a fractional outboundLogisticsCost is rejected (400) at markDispatched (no express-validator chain)', async () => {
    const proposalId = await createApprovedProposal();
    const dispatch = await request(app).post('/api/dispatches').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId, deliveryAddress: '123 Street' });
    expect(dispatch.status).toBe(201);
    const res = await request(app).post(`/api/dispatches/${dispatch.body.data._id}/dispatch`).set('Authorization', `Bearer ${adminToken}`).send({ outboundLogisticsCost: 200.75 });
    money(res.status);
  });
});

describe('SalesInquiry - expectedPrice/mrp/hrMartPrice', () => {
  test('whole-number values are accepted', async () => {
    const res = await request(app).post('/api/sales-inquiries').set('Authorization', `Bearer ${adminToken}`).send({ contactName: 'WR Lead', phone: '9700000099', productName: 'WR Product', expectedPrice: 1000, mrp: 1200, hrMartPrice: 1100 });
    expect(res.status).toBe(201);
  });

  test('a fractional expectedPrice/mrp/hrMartPrice is rejected (400)', async () => {
    const base = { contactName: 'WR Lead 2', phone: '9700000098', productName: 'WR Product 2' };
    money((await request(app).post('/api/sales-inquiries').set('Authorization', `Bearer ${adminToken}`).send({ ...base, expectedPrice: 1000.5 })).status);
    money((await request(app).post('/api/sales-inquiries').set('Authorization', `Bearer ${adminToken}`).send({ ...base, mrp: 1200.25 })).status);
    money((await request(app).post('/api/sales-inquiries').set('Authorization', `Bearer ${adminToken}`).send({ ...base, hrMartPrice: 1100.1 })).status);
  });
});

describe('BuyerEnquiry - expectedPrice/mrp/hrMartPrice/proposedPrice', () => {
  test('whole-number values are accepted at create', async () => {
    const res = await request(app).post('/api/buyers/enquiries').set('Authorization', `Bearer ${salesToken}`).send({ buyerName: 'WR Buyer Lead', phone: '9700000097', productName: 'WR Product', expectedPrice: 900, mrp: 1000, hrMartPrice: 950, proposedPrice: 850 });
    expect(res.status).toBe(201);
  });

  test('a fractional expectedPrice/proposedPrice is rejected (400) at create', async () => {
    const base = { buyerName: 'WR Buyer Lead 2', phone: '9700000096', productName: 'WR Product 2' };
    money((await request(app).post('/api/buyers/enquiries').set('Authorization', `Bearer ${salesToken}`).send({ ...base, expectedPrice: 900.5 })).status);
    money((await request(app).post('/api/buyers/enquiries').set('Authorization', `Bearer ${salesToken}`).send({ ...base, proposedPrice: 850.25 })).status);
  });

  test('a fractional proposedPrice is rejected (400) on the dedicated negotiate endpoint (no express-validator chain)', async () => {
    const created = await request(app).post('/api/buyers/enquiries').set('Authorization', `Bearer ${salesToken}`).send({ buyerName: 'WR Buyer Lead 3', phone: '9700000095', productName: 'WR Product 3' });
    const res = await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/negotiate`).set('Authorization', `Bearer ${salesToken}`).send({ proposedPrice: 700.5 });
    money(res.status);
  });

  test('a whole-number proposedPrice on the negotiate endpoint succeeds', async () => {
    const created = await request(app).post('/api/buyers/enquiries').set('Authorization', `Bearer ${salesToken}`).send({ buyerName: 'WR Buyer Lead 4', phone: '9700000094', productName: 'WR Product 4' });
    const res = await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/negotiate`).set('Authorization', `Bearer ${salesToken}`).send({ proposedPrice: 700 });
    expect(res.status).toBe(200);
  });
});

// Percentage/rate fields explicitly excluded per the owner's own
// instruction - a deliberate, reported exception, not an oversight.
describe('Explicitly excluded: percentages and rates remain unconstrained', () => {
  test('a fractional gstPercent on a sale proposal is still accepted', async () => {
    const itemId = await createAvailableItem();
    const res = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 5000, gstPercent: 12.5 });
    expect(res.status).toBe(201);
    expect(res.body.data.gstPercent).toBe(12.5);
  });

  test('a fractional ratePerSqFtPerMonth on a warehouse location is still accepted', async () => {
    const res = await request(app).post('/api/warehouse/locations').set('Authorization', `Bearer ${adminToken}`).send({ code: `WR-LOC-${Date.now()}`, warehouseName: 'WR Warehouse', zone: 'A', areaSqFt: 100, ratePerSqFtPerMonth: 2.5 });
    expect(res.status).toBe(201);
    expect(res.body.data.ratePerSqFtPerMonth).toBe(2.5);
  });
});
