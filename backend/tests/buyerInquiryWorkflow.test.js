const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const Buyer = require('../models/Buyer');
const BuyerEnquiry = require('../models/BuyerEnquiry');
const Invoice = require('../models/Invoice');
const AgentCommission = require('../models/AgentCommission');
const Settlement = require('../models/Settlement');

let app;
let adminToken;
let staffToken;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@buyerinqwf.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  // Unauthorized-role account, for the permission checks below - Warehouse
  // Staff is deliberately not in canManage (authorize(ADMIN, SALES_MANAGER)).
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@buyerinqwf.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@buyerinqwf.com', password: 'StaffPass123' })).body.data.token;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniquePhone() {
  return `9${String(Date.now()).slice(-9)}`;
}

async function createEnquiry(overrides = {}) {
  return request(app)
    .post('/api/buyers/enquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      buyerName: 'Rajesh Kumar',
      phone: uniquePhone(),
      productName: 'Industrial Shelving Unit',
      ...overrides,
    });
}

// 1. Create a Buyer Inquiry.
test('creating a buyer inquiry succeeds with the required fields and defaults to Open', async () => {
  const res = await createEnquiry();
  expect(res.status).toBe(201);
  expect(res.body.data.status).toBe('Open');
  expect(res.body.data.buyerName).toBe('Rajesh Kumar');
  expect(res.body.data.negotiationHistory).toEqual([]);
  expect(res.body.data.convertedToBuyer).toBeFalsy();
});

// Discovered (not assumed) behavior: createEnquiry seeds negotiationHistory
// from an initial proposedPrice when one is supplied at creation time.
test('creating a buyer inquiry with an initial proposedPrice seeds the negotiation history', async () => {
  const res = await createEnquiry({ proposedPrice: 4500, note: 'Opening offer' });
  expect(res.status).toBe(201);
  expect(res.body.data.negotiationHistory).toHaveLength(1);
  expect(res.body.data.negotiationHistory[0].proposedPrice).toBe(4500);
});

// 2. Verify required-field validation.
test('creating a buyer inquiry without buyerName, phone or productName is rejected (400)', async () => {
  const res = await request(app).post('/api/buyers/enquiries').set('Authorization', `Bearer ${adminToken}`).send({});
  expect(res.status).toBe(400);
  const fields = res.body.details.map((d) => d.field);
  expect(fields).toEqual(expect.arrayContaining(['buyerName', 'phone', 'productName']));
});

// 3. Retrieve the created inquiry.
test('the created inquiry can be retrieved by id', async () => {
  const created = await createEnquiry({ buyerName: 'Retrieve Me' });
  const res = await request(app).get(`/api/buyers/enquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(200);
  expect(res.body.data.buyerName).toBe('Retrieve Me');
});

// 4. Update inquiry details where supported.
test('updating an inquiry changes editable fields but never the immutable ones', async () => {
  const created = await createEnquiry({ proposedPrice: 1000 });
  const enquiryId = created.body.data._id;

  const res = await request(app)
    .put(`/api/buyers/enquiries/${enquiryId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      buyerName: 'Rajesh Kumar',
      phone: created.body.data.phone,
      productName: 'Updated Product Name',
      // Attempting to overwrite immutable fields directly - the controller
      // must silently ignore these, not error and not apply them.
      negotiationHistory: [],
      convertedToBuyer: '64b000000000000000000000',
    });

  expect(res.status).toBe(200);
  expect(res.body.data.productName).toBe('Updated Product Name');
  expect(res.body.data.negotiationHistory).toHaveLength(1); // untouched, not wiped by the attempted []
  expect(res.body.data.convertedToBuyer).toBeFalsy(); // untouched, not set from the attempted value
});

// 5. Update negotiation/status where supported.
test('adding a negotiation entry appends to history and moves status to Negotiating', async () => {
  const created = await createEnquiry();
  const res = await request(app)
    .post(`/api/buyers/enquiries/${created.body.data._id}/negotiate`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ proposedPrice: 3000, note: 'Counter-offer' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('Negotiating');
  expect(res.body.data.negotiationHistory).toHaveLength(1);
});

test('updating status directly accepts a valid status and rejects an invalid one', async () => {
  const created = await createEnquiry();
  const valid = await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Negotiating' });
  expect(valid.status).toBe(200);
  expect(valid.body.data.status).toBe('Negotiating');

  const invalid = await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'NotARealStatus' });
  expect(invalid.status).toBe(400);
});

// 6/7/8. Convert the inquiry into a Buyer; verify the Buyer record and the
// inquiry's conversion status/relationship.
test('converting an inquiry creates a real Buyer and links it back to the inquiry', async () => {
  const created = await createEnquiry({ buyerName: 'Convert Me', companyName: 'Convert Co' });
  const buyersBefore = await Buyer.countDocuments({});

  const convertRes = await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${adminToken}`);
  expect(convertRes.status).toBe(201);
  const { buyer, enquiry } = convertRes.body.data;
  expect(buyer.name).toBe('Convert Me');
  expect(buyer.businessName).toBe('Convert Co');
  expect(buyer.buyerId).toBeTruthy();
  expect(enquiry.status).toBe('Converted');
  expect(enquiry.convertedToBuyer).toBe(buyer._id);
  expect(enquiry.buyer).toBe(buyer._id);
  expect(enquiry.convertedAt).toBeTruthy();

  expect(await Buyer.countDocuments({})).toBe(buyersBefore + 1);

  const refetched = await request(app).get(`/api/buyers/enquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
  expect(refetched.body.data.status).toBe('Converted');
  expect(String(refetched.body.data.convertedToBuyer._id || refetched.body.data.convertedToBuyer)).toBe(buyer._id);
});

// 9. Verify unauthorized access is rejected.
test('unauthenticated and unauthorized-role requests are rejected', async () => {
  const noAuth = await request(app).post('/api/buyers/enquiries').send({ buyerName: 'X', phone: '9000000000', productName: 'X' });
  expect(noAuth.status).toBe(401);

  const wrongRole = await request(app).post('/api/buyers/enquiries').set('Authorization', `Bearer ${staffToken}`).send({ buyerName: 'X', phone: '9000000000', productName: 'X' });
  expect(wrongRole.status).toBe(403);

  const created = await createEnquiry();
  const wrongRoleConvert = await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${staffToken}`);
  expect(wrongRoleConvert.status).toBe(403);
});

// 10. Verify duplicate conversion does not create duplicate Buyer records.
test('converting an already-converted inquiry a second time is rejected and creates no second Buyer', async () => {
  const created = await createEnquiry({ buyerName: 'Only Once' });
  const first = await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${adminToken}`);
  expect(first.status).toBe(201);

  const buyersAfterFirst = await Buyer.countDocuments({});
  const second = await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${adminToken}`);
  expect(second.status).toBe(409);
  expect(await Buyer.countDocuments({})).toBe(buyersAfterFirst);
});

// Section 4 - Financial and data integrity: creating/converting a buyer
// inquiry must never touch Invoice, AgentCommission or Settlement at all -
// none of this controller code references any of those models.
test('buyer inquiry creation and conversion never create an Invoice, AgentCommission, or Settlement', async () => {
  const before = {
    invoices: await Invoice.countDocuments({}),
    commissions: await AgentCommission.countDocuments({}),
    settlements: await Settlement.countDocuments({}),
  };

  const created = await createEnquiry({ buyerName: 'No Side Effects' });
  await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/negotiate`).set('Authorization', `Bearer ${adminToken}`).send({ proposedPrice: 999 });
  await request(app).post(`/api/buyers/enquiries/${created.body.data._id}/convert-to-buyer`).set('Authorization', `Bearer ${adminToken}`);

  expect(await Invoice.countDocuments({})).toBe(before.invoices);
  expect(await AgentCommission.countDocuments({})).toBe(before.commissions);
  expect(await Settlement.countDocuments({})).toBe(before.settlements);
});

// Global Delete Management System, Phase 1.
describe('Permanent delete', () => {
  test('Admin can delete an eligible inquiry, with a confirming reason, and it is truly gone', async () => {
    const created = await createEnquiry({ buyerName: 'Delete Me' });
    const res = await request(app).delete(`/api/buyers/enquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'data entry mistake' });
    expect(res.status).toBe(200);
    expect(await BuyerEnquiry.findById(created.body.data._id)).toBeNull();
  });

  test('Warehouse Staff (not granted by default) cannot delete (403), and the inquiry survives', async () => {
    const created = await createEnquiry({ buyerName: 'Protected' });
    const res = await request(app).delete(`/api/buyers/enquiries/${created.body.data._id}`).set('Authorization', `Bearer ${staffToken}`).send({ reason: 'trying anyway' });
    expect(res.status).toBe(403);
    expect(await BuyerEnquiry.findById(created.body.data._id)).toBeTruthy();
  });

  test('a reason is mandatory (400), and the inquiry survives', async () => {
    const created = await createEnquiry({ buyerName: 'Needs Reason' });
    const res = await request(app).delete(`/api/buyers/enquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(res.status).toBe(400);
    expect(await BuyerEnquiry.findById(created.body.data._id)).toBeTruthy();
  });

  test('deleting an already-deleted inquiry is a safe 404, not a crash', async () => {
    const created = await createEnquiry({ buyerName: 'Delete Twice' });
    const first = await request(app).delete(`/api/buyers/enquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first' });
    expect(first.status).toBe(200);
    const second = await request(app).delete(`/api/buyers/enquiries/${created.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second' });
    expect(second.status).toBe(404);
  });

  test('GET /api/permissions/mine reports buyerEnquiries.singleDelete true for Admin, false for Warehouse Staff', async () => {
    const adminPerms = await request(app).get('/api/permissions/mine').set('Authorization', `Bearer ${adminToken}`);
    expect(adminPerms.body.data.find((m) => m.module === 'buyerEnquiries').singleDelete).toBe(true);
    const staffPerms = await request(app).get('/api/permissions/mine').set('Authorization', `Bearer ${staffToken}`);
    expect(staffPerms.body.data.find((m) => m.module === 'buyerEnquiries').singleDelete).toBe(false);
  });
});
