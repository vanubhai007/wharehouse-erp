const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const Buyer = require('../models/Buyer');
const Invoice = require('../models/Invoice');
const AgentCommission = require('../models/AgentCommission');
const Settlement = require('../models/Settlement');
const SalesInquiry = require('../models/SalesInquiry');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const Item = require('../models/Item');
const Customer = require('../models/Customer');

let app;
let adminToken;
let staffToken;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@salesinqwf.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  // Unauthorized-role account - Warehouse Staff is not in canManage
  // (authorize(ADMIN, SALES_MANAGER)) for this module either.
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@salesinqwf.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@salesinqwf.com', password: 'StaffPass123' })).body.data.token;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniquePhone() {
  return `9${String(Date.now()).slice(-9)}`;
}

async function createInquiry(overrides = {}) {
  return request(app)
    .post('/api/sales-inquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      contactName: 'Priya Sharma',
      phone: uniquePhone(),
      productName: 'Office Desk Set',
      ...overrides,
    });
}

// 1. Create a Sales Inquiry.
test('creating a sales inquiry succeeds with the required fields, gets an inquiryNumber, and defaults to New', async () => {
  const res = await createInquiry();
  expect(res.status).toBe(201);
  expect(res.body.data.status).toBe('New');
  expect(res.body.data.inquiryNumber).toMatch(/^SI-/);
  expect(res.body.data.contactName).toBe('Priya Sharma');
});

// 2. Verify required-field validation.
test('creating a sales inquiry without contactName, phone or productName is rejected (400)', async () => {
  const res = await request(app).post('/api/sales-inquiries').set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(400);
  const fields = res.body.details.map((d) => d.field);
  expect(fields).toEqual(expect.arrayContaining(['contactName', 'phone', 'productName']));
});

// Phase INV-E: convertedToBuyer/convertedAt were already protected on
// update (test 5 below) but, before this phase, had no equivalent
// protection on create at all - a client could forge an inquiry that
// claims to already be converted (pointing at any Buyer id, with any
// date) without ever going through the real convert-to-buyer endpoint.
test('creating a sales inquiry cannot forge convertedToBuyer or convertedAt directly', async () => {
  const res = await createInquiry({ convertedToBuyer: '64b000000000000000000000', convertedAt: '2020-01-01T00:00:00.000Z' });
  expect(res.status).toBe(201);
  expect(res.body.data.convertedToBuyer).toBeFalsy();
  expect(res.body.data.convertedAt).toBeFalsy();
});

// Phase INV-E: status 'Converted' is a workflow outcome of convertToBuyer
// alone - a client must never be able to reach it directly through create,
// update, or the dedicated status endpoint.
test('creating a sales inquiry with status "Converted" directly is rejected (400), never silently accepted', async () => {
  const res = await createInquiry({ status: 'Converted' });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/Convert to Buyer/i);
});

test('updating a sales inquiry to status "Converted" directly is rejected (400), never silently accepted', async () => {
  const created = await createInquiry();
  const res = await request(app).put(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({
    contactName: created.body.data.contactName,
    phone: created.body.data.phone,
    productName: created.body.data.productName,
    status: 'Converted',
  });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/Convert to Buyer/i);

  const unchanged = await request(app).get(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(unchanged.body.data.status).toBe('New'); // never touched by the rejected request
});

test('the status endpoint rejects a direct "Converted" value (400), distinct from the existing already-Converted 409 lock', async () => {
  const created = await createInquiry();
  const res = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Converted' });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/Convert to Buyer/i);
});

// 3. Retrieve the inquiry.
test('the created inquiry can be retrieved by id', async () => {
  const created = await createInquiry({ contactName: 'Retrieve Me' });
  const res = await request(app).get(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(200);
  expect(res.body.data.contactName).toBe('Retrieve Me');
});

// 4. Update its status using valid existing statuses.
// Not assumed to be a linear Buyer-Inquiry-style sequence: the controller
// enforces no transition order at all (only a post-Converted lock), so a
// direct New -> Lost jump is valid, existing behavior, not a workaround.
test('status can be updated directly between any two non-Converted statuses, with no enforced linear order', async () => {
  const created = await createInquiry();
  const toContacted = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Contacted' });
  expect(toContacted.status).toBe(200);
  expect(toContacted.body.data.status).toBe('Contacted');

  const toLost = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Lost' });
  expect(toLost.status).toBe(200);
  expect(toLost.body.data.status).toBe('Lost');
});

// 5. Update details where supported.
test('updating an inquiry changes editable fields but never inquiryNumber or the conversion fields', async () => {
  const created = await createInquiry();
  const res = await request(app)
    .put(`/api/sales-inquiries/${created.body.data._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      contactName: 'Priya Sharma',
      phone: created.body.data.phone,
      productName: 'Updated Product Name',
      inquiryNumber: 'SI-HACKED',
      convertedToBuyer: '64b000000000000000000000',
    });

  expect(res.status).toBe(200);
  expect(res.body.data.productName).toBe('Updated Product Name');
  expect(res.body.data.inquiryNumber).toBe(created.body.data.inquiryNumber); // unchanged
  expect(res.body.data.convertedToBuyer).toBeFalsy(); // unchanged
});

// 6/7. Convert using the existing conversion flow; verify the resulting
// record and relationship.
test('converting an inquiry creates a real Buyer, links it back, and locks status to Converted', async () => {
  const created = await createInquiry({ contactName: 'Convert Me', company: 'Convert Co' });
  const buyersBefore = await Buyer.countDocuments({});

  const convertRes = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${adminToken}`);
  expect(convertRes.status).toBe(201);
  const { buyer, inquiry } = convertRes.body.data;
  expect(buyer.name).toBe('Convert Me');
  expect(buyer.businessName).toBe('Convert Co');
  expect(inquiry.status).toBe('Converted');
  expect(inquiry.convertedToBuyer).toBe(buyer._id);
  expect(inquiry.buyer).toBe(buyer._id);
  expect(await Buyer.countDocuments({})).toBe(buyersBefore + 1);

  // Existing rule: once Converted, status can never be changed again -
  // not even to another otherwise-valid status.
  const lockedStatus = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Lost' });
  expect(lockedStatus.status).toBe(409);
});

// 8. Verify invalid status values are rejected safely.
// Discovered behavior: statusUpdateValidator (express-validator) runs
// before the controller, so this is a clean 400, not an uncaught Mongoose
// ValidationError.
test('an invalid status value on the status endpoint is rejected with a clean 400, not a server error', async () => {
  const created = await createInquiry();
  const res = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'NotARealStatus' });
  expect(res.status).toBe(400);
  expect(res.body.details.some((d) => d.field === 'status')).toBe(true);
});

// 9. Verify unauthorized access is rejected.
test('unauthenticated and unauthorized-role requests are rejected', async () => {
  const noAuth = await request(app).post('/api/sales-inquiries').send({ contactName: 'X', phone: '9000000000', productName: 'X' });
  expect(noAuth.status).toBe(401);

  const wrongRole = await request(app).post('/api/sales-inquiries').set('Authorization', `Bearer ${staffToken}`).send({ contactName: 'X', phone: '9000000000', productName: 'X' });
  expect(wrongRole.status).toBe(403);

  const created = await createInquiry();
  const wrongRoleConvert = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${staffToken}`);
  expect(wrongRoleConvert.status).toBe(403);
});

// 10. Verify duplicate conversion is prevented where the implementation supports it.
// Supported here via the convertedToBuyer idempotency guard (same pattern
// as Buyer Inquiry and Settlement elsewhere in this codebase).
test('converting an already-converted inquiry a second time is rejected and creates no second Buyer', async () => {
  const created = await createInquiry({ contactName: 'Only Once' });
  const first = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${adminToken}`);
  expect(first.status).toBe(201);

  const buyersAfterFirst = await Buyer.countDocuments({});
  const second = await request(app).post(`/api/sales-inquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${adminToken}`);
  expect(second.status).toBe(409);
  expect(await Buyer.countDocuments({})).toBe(buyersAfterFirst);
});

// Section 4 - Financial and data integrity: creating/converting a sales
// inquiry must never touch Invoice, AgentCommission or Settlement - none of
// this controller code references any of those models.
test('sales inquiry creation and conversion never create an Invoice, AgentCommission, or Settlement', async () => {
  const before = {
    invoices: await Invoice.countDocuments({}),
    commissions: await AgentCommission.countDocuments({}),
    settlements: await Settlement.countDocuments({}),
  };

  const created = await createInquiry({ contactName: 'No Side Effects' });
  await request(app).post(`/api/sales-inquiries/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Qualified' });
  await request(app).post(`/api/sales-inquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${adminToken}`);

  expect(await Invoice.countDocuments({})).toBe(before.invoices);
  expect(await AgentCommission.countDocuments({})).toBe(before.commissions);
  expect(await Settlement.countDocuments({})).toBe(before.settlements);
});

// Global Delete Management System, Phase 1.
describe('Permanent delete', () => {
  test('Admin can delete an eligible inquiry, with a confirming reason, and it is truly gone', async () => {
    const created = await createInquiry({ contactName: 'Delete Me' });
    const res = await request(app).delete(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'data entry mistake' });
    expect(res.status).toBe(200);
    expect(await SalesInquiry.findById(created.body.data._id)).toBeNull();
  });

  test('Warehouse Staff (not granted by default) cannot delete (403), and the inquiry survives', async () => {
    const created = await createInquiry({ contactName: 'Protected' });
    const res = await request(app).delete(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${staffToken}`).send({ reason: 'trying anyway' });
    expect(res.status).toBe(403);
    expect(await SalesInquiry.findById(created.body.data._id)).toBeTruthy();
  });

  test('a reason is mandatory (400), and the inquiry survives', async () => {
    const created = await createInquiry({ contactName: 'Needs Reason' });
    const res = await request(app).delete(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(res.status).toBe(400);
    expect(await SalesInquiry.findById(created.body.data._id)).toBeTruthy();
  });

  test('deleting an already-deleted inquiry is a safe 404, not a crash', async () => {
    const created = await createInquiry({ contactName: 'Delete Twice' });
    const first = await request(app).delete(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first' });
    expect(first.status).toBe(200);
    const second = await request(app).delete(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second' });
    expect(second.status).toBe(404);
  });

  test('an inquiry with a Stock Availability Alert cannot be deleted (409), and the alert survives unchanged', async () => {
    const created = await createInquiry({ contactName: 'Has An Alert' });
    const owner = await Customer.create({ customerId: `CUST-SIWF-${Date.now()}`, name: 'Alert Owner', phone: '9000000777' });
    const item = await Item.create({ itemId: `ITM-SIWF-${Date.now()}`, name: 'Matched Item', category: 'Electronics', owner: owner._id, purchaseCost: 500 });
    const alert = await StockAvailabilityAlert.create({
      inquiry: created.body.data._id,
      item: item._id,
      matchType: 'Strict',
      matchReason: 'test match',
      quantityRequested: 1,
      quantityAvailable: 1,
      dedupeKey: `test:${created.body.data._id}:${item._id}`,
    });

    const res = await request(app).delete(`/api/sales-inquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'has an alert' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/alert/i);
    expect(await SalesInquiry.findById(created.body.data._id)).toBeTruthy();
    expect(await StockAvailabilityAlert.findById(alert._id)).toBeTruthy();
  });

  test('GET /api/permissions/mine reports salesInquiries.singleDelete true for Admin, false for Warehouse Staff', async () => {
    const adminPerms = await request(app).get('/api/permissions/mine').set('Authorization', `Bearer ${adminToken}`);
    expect(adminPerms.body.data.find((m) => m.module === 'salesInquiries').singleDelete).toBe(true);
    const staffPerms = await request(app).get('/api/permissions/mine').set('Authorization', `Bearer ${staffToken}`);
    expect(staffPerms.body.data.find((m) => m.module === 'salesInquiries').singleDelete).toBe(false);
  });
});
