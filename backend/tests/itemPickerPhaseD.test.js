const request = require('supertest');
// Sales Agent creation (used in the final describe block) requires a
// transaction - see salesAgentController.createAgent - so this whole file
// uses the replica-set-backed harness, not plain testUtils.js.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const SalesInquiry = require('../models/SalesInquiry');
const BuyerEnquiry = require('../models/BuyerEnquiry');
const Item = require('../models/Item');

let app;
let adminToken;
let staffToken; // Warehouse Staff - no salesInquiries/buyerEnquiries permission (known-blocked role elsewhere in this suite)
let agentToken;
let customerId;
let itemMongoId;
let itemWithPhotoMongoId;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phased-picker.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@phased-picker.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@phased-picker.com', password: 'StaffPass123' })).body.data.token;

  const customerRes = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase D Picker Owner', phone: '9970000001' });
  customerId = customerRes.body.data._id;

  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Picker Test Item', category: 'Electronics', owner: customerId, purchaseCost: 500 });
  itemMongoId = itemRes.body.data._id;

  // A second item that genuinely has a mainPhoto, created directly via the
  // model (bypassing the Cloudinary-approval write path, which Phase C's
  // fileRefs.test.js already covers) purely to verify the populate/read
  // path returns it correctly.
  const itemWithPhoto = await Item.create({
    itemId: `ITM-PICKER-PHOTO-${Date.now()}`,
    name: 'Picker Test Item With Photo',
    category: 'Electronics',
    owner: customerId,
    purchaseCost: 500,
    mainPhoto: { url: 'https://res.cloudinary.com/demo/image/upload/hrwarehouse/items/picker-main', publicId: 'hrwarehouse/items/picker-main' },
  });
  itemWithPhotoMongoId = String(itemWithPhoto._id);
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

// -----------------------------------------------------------------------
// Sales Inquiry
// -----------------------------------------------------------------------
describe('Sales Inquiry optional Item Picker', () => {
  test('creates successfully with no item reference (existing free-text behavior unchanged)', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'No Item Lead', phone: `99${suffix}`.slice(0, 10), productName: 'Free text product' });
    expect(res.status).toBe(201);
    expect(res.body.data.item).toBeFalsy();
  });

  test('creates successfully with a valid item reference, returned populated with mainPhoto on fetch', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'With Item Lead', phone: `99${suffix}`.slice(0, 10), productName: 'Linked product', item: itemMongoId });
    expect(res.status).toBe(201);

    const fetched = await request(app).get(`/api/sales-inquiries/${res.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.body.data.item._id).toBe(itemMongoId);
    expect(fetched.body.data.item.itemId).toBeTruthy();
    // This test item has no mainPhoto set - Mongoose/JSON simply omits an
    // unset optional field rather than including it as null, so accessing
    // it must not throw and must be falsy, not literally present as a key.
    expect(fetched.body.data.item.mainPhoto).toBeFalsy();
  });

  test('when the selected item actually has a mainPhoto, it is returned via the trusted Item record, never from client input', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Photo Item Lead', phone: `99${suffix}`.slice(0, 10), productName: 'Linked product with photo', item: itemWithPhotoMongoId });
    expect(res.status).toBe(201);

    const fetched = await request(app).get(`/api/sales-inquiries/${res.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.body.data.item.mainPhoto.publicId).toBe('hrwarehouse/items/picker-main');
  });

  test('rejects a malformed item id with a clean 400 and creates nothing', async () => {
    const before = await SalesInquiry.countDocuments();
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Bad Item Lead', phone: `99${suffix}`.slice(0, 10), productName: 'X', item: 'not-a-valid-id' });
    expect(res.status).toBe(400);
    expect(await SalesInquiry.countDocuments()).toBe(before);
  });

  test('rejects a well-formed but nonexistent item id safely', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Ghost Item Lead', phone: `99${suffix}`.slice(0, 10), productName: 'X', item: '64b000000000000000000000' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/could not be found/i);
  });

  test('an existing inquiry created before this field existed continues to load and update without error', async () => {
    const suffix = uniqueSuffix();
    const legacy = await SalesInquiry.create({
      inquiryNumber: `SI-LEGACY-${suffix}`,
      contactName: 'Legacy Lead',
      phone: `99${suffix}`.slice(0, 10),
      productName: 'Pre-existing free text item',
      // no `item` field at all - simulates a document from before Phase D
    });
    const fetched = await request(app).get(`/api/sales-inquiries/${legacy._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.item).toBeFalsy();

    const updated = await request(app)
      .put(`/api/sales-inquiries/${legacy._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Legacy Lead', phone: legacy.phone, productName: 'Still works' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.item).toBeFalsy();
  });

  test('an item reference can be added and then cleared via update', async () => {
    const suffix = uniqueSuffix();
    const created = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Clear Test Lead', phone: `99${suffix}`.slice(0, 10), productName: 'X' });
    const id = created.body.data._id;

    const added = await request(app)
      .put(`/api/sales-inquiries/${id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Clear Test Lead', phone: created.body.data.phone, productName: 'X', item: itemMongoId });
    expect(added.status).toBe(200);
    expect(added.body.data.item).toBe(itemMongoId);

    const cleared = await request(app)
      .put(`/api/sales-inquiries/${id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contactName: 'Clear Test Lead', phone: created.body.data.phone, productName: 'X', item: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.item).toBeFalsy();

    const stored = await SalesInquiry.findById(id);
    expect(stored.item).toBeFalsy();
  });

  test('a role without salesInquiries permission cannot use the picker path either (no new exposure)', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ contactName: 'X', phone: `99${suffix}`.slice(0, 10), productName: 'X', item: itemMongoId });
    expect(res.status).toBe(403);
  });
});

// -----------------------------------------------------------------------
// Buyer Inquiry (BuyerEnquiry)
// -----------------------------------------------------------------------
describe('Buyer Inquiry optional Item Picker', () => {
  test('creates successfully with no item reference', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/buyers/enquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'No Item Buyer', phone: `99${suffix}`.slice(0, 10), productName: 'Free text product' });
    expect(res.status).toBe(201);
    expect(res.body.data.item).toBeFalsy();
  });

  test('creates successfully with a valid item reference, returned populated with mainPhoto on fetch', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/buyers/enquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'With Item Buyer', phone: `99${suffix}`.slice(0, 10), productName: 'Linked product', item: itemMongoId });
    expect(res.status).toBe(201);

    const fetched = await request(app).get(`/api/buyers/enquiries/${res.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.body.data.item._id).toBe(itemMongoId);
    expect(fetched.body.data.item.mainPhoto).toBeFalsy();
  });

  test('when the selected item actually has a mainPhoto, it is returned via the trusted Item record', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/buyers/enquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'Photo Item Buyer', phone: `99${suffix}`.slice(0, 10), productName: 'Linked product with photo', item: itemWithPhotoMongoId });
    expect(res.status).toBe(201);

    const fetched = await request(app).get(`/api/buyers/enquiries/${res.body.data._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.body.data.item.mainPhoto.publicId).toBe('hrwarehouse/items/picker-main');
  });

  test('rejects a malformed item id and a well-formed but nonexistent one', async () => {
    const before = await BuyerEnquiry.countDocuments();
    const suffix = uniqueSuffix();
    const malformed = await request(app)
      .post('/api/buyers/enquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'Bad Item Buyer', phone: `99${suffix}`.slice(0, 10), productName: 'X', item: 'not-a-valid-id' });
    expect(malformed.status).toBe(400);

    const ghost = await request(app)
      .post('/api/buyers/enquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'Ghost Item Buyer', phone: `99${suffix + 1}`.slice(0, 10), productName: 'X', item: '64b000000000000000000000' });
    expect(ghost.status).toBe(400);
    expect(ghost.body.message).toMatch(/could not be found/i);

    expect(await BuyerEnquiry.countDocuments()).toBe(before);
  });

  test('an existing enquiry created before this validation existed continues to load and update without error', async () => {
    const suffix = uniqueSuffix();
    const legacy = await BuyerEnquiry.create({
      buyerName: 'Legacy Buyer',
      phone: `99${suffix}`.slice(0, 10),
      productName: 'Pre-existing free text item',
    });
    const fetched = await request(app).get(`/api/buyers/enquiries/${legacy._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.item).toBeFalsy();

    const updated = await request(app)
      .put(`/api/buyers/enquiries/${legacy._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'Legacy Buyer', phone: legacy.phone, productName: 'Still works' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.item).toBeFalsy();
  });

  test('an item reference can be added and then cleared via update', async () => {
    const suffix = uniqueSuffix();
    const created = await request(app)
      .post('/api/buyers/enquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'Clear Test Buyer', phone: `99${suffix}`.slice(0, 10), productName: 'X' });
    const id = created.body.data._id;

    const added = await request(app)
      .put(`/api/buyers/enquiries/${id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'Clear Test Buyer', phone: created.body.data.phone, productName: 'X', item: itemMongoId });
    expect(added.status).toBe(200);
    expect(added.body.data.item).toBe(itemMongoId);

    const cleared = await request(app)
      .put(`/api/buyers/enquiries/${id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ buyerName: 'Clear Test Buyer', phone: created.body.data.phone, productName: 'X', item: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.item).toBeFalsy();

    const stored = await BuyerEnquiry.findById(id);
    expect(stored.item).toBeFalsy();
  });

  test('a role without buyerEnquiries permission cannot use the picker path either', async () => {
    const suffix = uniqueSuffix();
    const res = await request(app)
      .post('/api/buyers/enquiries')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ buyerName: 'X', phone: `99${suffix}`.slice(0, 10), productName: 'X', item: itemMongoId });
    expect(res.status).toBe(403);
  });
});

// -----------------------------------------------------------------------
// Sales Agent ownership restriction - confirm this phase introduced no new
// exposure for the Sales Agent role (which never had direct access to
// either module to begin with).
// -----------------------------------------------------------------------
describe('Sales Agent access is unaffected by the Item Picker addition', () => {
  test('a Sales Agent still cannot reach the generic sales-inquiries or buyer-enquiries routes at all', async () => {
    const agentRes = await request(app)
      .post('/api/sales-agents')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Phase D Picker Agent', email: 'phasedpickeragent@phased-picker.com', password: 'AgentPass123', commissionPercent: 10 });
    agentToken = (await request(app).post('/api/auth/login').send({ email: 'phasedpickeragent@phased-picker.com', password: 'AgentPass123' })).body.data.token;

    const salesRes = await request(app)
      .post('/api/sales-inquiries')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ contactName: 'X', phone: '9999999999', productName: 'X', item: itemMongoId });
    expect(salesRes.status).toBe(403);

    const buyerRes = await request(app)
      .post('/api/buyers/enquiries')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ buyerName: 'X', phone: '9999999998', productName: 'X', item: itemMongoId });
    expect(buyerRes.status).toBe(403);

    const itemSearchRes = await request(app).get('/api/items?search=Picker').set('Authorization', `Bearer ${agentToken}`);
    expect(itemSearchRes.status).toBe(403); // the picker's own search endpoint is also unreachable by a Sales Agent
  });
});
