const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const Item = require('../models/Item');

let app;
let adminToken;
let staffToken;
let customerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@refurbwf.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@refurbwf.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@refurbwf.com', password: 'StaffPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Refurb Owner', phone: '9123450001' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function createItemInWarehouse() {
  const res = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `Refurb Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: res.body.data._id }, { status: 'In Warehouse' });
  return res.body.data._id;
}

async function createJob(itemId) {
  const res = await request(app)
    .post('/api/refurbishments')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ item: itemId, workDescription: 'Replace battery', assignedTo: 'In-house tech', startDate: new Date().toISOString() });
  return res.body.data;
}

test('full lifecycle: Assigned -> In Progress -> Completed -> Approved', async () => {
  const itemId = await createItemInWarehouse();
  const job = await createJob(itemId);
  expect(job.status).toBe('Assigned');

  const started = await request(app).post(`/api/refurbishments/${job._id}/start`).set('Authorization', `Bearer ${staffToken}`);
  expect(started.status).toBe(200);
  expect(started.body.data.status).toBe('In Progress');

  const completed = await request(app).post(`/api/refurbishments/${job._id}/complete`).set('Authorization', `Bearer ${staffToken}`).send({ conditionAfter: 'Good' });
  expect(completed.status).toBe(200);
  expect(completed.body.data.status).toBe('Completed');

  const approved = await request(app).post(`/api/refurbishments/${job._id}/approve`).set('Authorization', `Bearer ${adminToken}`);
  expect(approved.status).toBe(200);
  expect(approved.body.data.status).toBe('Approved');
});

test('starting a job is optional - completing directly from Assigned still works (preserved behavior)', async () => {
  const itemId = await createItemInWarehouse();
  const job = await createJob(itemId);
  const completed = await request(app).post(`/api/refurbishments/${job._id}/complete`).set('Authorization', `Bearer ${staffToken}`).send({});
  expect(completed.status).toBe(200);
  expect(completed.body.data.status).toBe('Completed');
});

test('starting a job twice, or starting a non-Assigned job, is rejected', async () => {
  const itemId = await createItemInWarehouse();
  const job = await createJob(itemId);
  const first = await request(app).post(`/api/refurbishments/${job._id}/start`).set('Authorization', `Bearer ${staffToken}`);
  expect(first.status).toBe(200);
  const second = await request(app).post(`/api/refurbishments/${job._id}/start`).set('Authorization', `Bearer ${staffToken}`);
  expect(second.status).toBe(409);
});

test('approving a job that has not been completed is rejected (existing rule, unaffected)', async () => {
  const itemId = await createItemInWarehouse();
  const job = await createJob(itemId);
  await request(app).post(`/api/refurbishments/${job._id}/start`).set('Authorization', `Bearer ${staffToken}`);
  const res = await request(app).post(`/api/refurbishments/${job._id}/approve`).set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(400);
});

test('creating a job on an In Warehouse item moves it to Under Refurbishment (existing behavior, unaffected)', async () => {
  const itemId = await createItemInWarehouse();
  await createJob(itemId);
  const item = await request(app).get(`/api/items/${itemId}`).set('Authorization', `Bearer ${adminToken}`);
  expect(item.body.data.status).toBe('Under Refurbishment');
});

// Phase V (T-02 fix): createJob no longer spreads req.body directly into
// Refurbishment.create - status/repairCost/approvedBy/approvedAt/
// completionDate/conditionAfter must never be settable at creation,
// regardless of what a direct API caller sends. The normal start/complete/
// approve workflow above (unchanged, all still passing) remains the only
// way to advance a job past 'Assigned'.
describe('Phase V (T-02): refurbishment creation rejects mass-assignment of protected fields', () => {
  test('normal job creation still works and defaults to Assigned', async () => {
    const itemId = await createItemInWarehouse();
    const res = await request(app)
      .post('/api/refurbishments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ item: itemId, workDescription: 'Repaint', assignedTo: 'Vendor X', startDate: new Date().toISOString(), notes: 'routine job' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('Assigned');
    expect(res.body.data.workDescription).toBe('Repaint');
    expect(res.body.data.notes).toBe('routine job');
    expect(res.body.data.repairCost).toBe(0);
    expect(res.body.data.approvedBy).toBeUndefined();
    expect(res.body.data.approvedAt).toBeUndefined();
    expect(res.body.data.completionDate).toBeUndefined();
    expect(res.body.data.conditionAfter).toBeUndefined();
  });

  test('supplying status: "Approved" at creation cannot bypass the start/complete/approve workflow', async () => {
    const itemId = await createItemInWarehouse();
    const res = await request(app)
      .post('/api/refurbishments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ item: itemId, workDescription: 'Test', assignedTo: 'Vendor Y', startDate: new Date().toISOString(), status: 'Approved' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('Assigned');

    // Confirm the normal workflow is still required to actually reach Approved.
    const start = await request(app).post(`/api/refurbishments/${res.body.data._id}/start`).set('Authorization', `Bearer ${staffToken}`);
    expect(start.status).toBe(200);
  });

  test('supplying repairCost, approvedBy and approvedAt at creation cannot set them directly', async () => {
    const itemId = await createItemInWarehouse();
    const res = await request(app)
      .post('/api/refurbishments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        item: itemId,
        workDescription: 'Test',
        assignedTo: 'Vendor Z',
        startDate: new Date().toISOString(),
        repairCost: 9999,
        approvedBy: adminToken, // arbitrary non-ObjectId value - must simply be ignored, never persisted
        approvedAt: '2020-01-01T00:00:00.000Z',
        completionDate: '2020-01-01T00:00:00.000Z',
        conditionAfter: 'Good',
      });
    expect(res.status).toBe(201);
    expect(res.body.data.repairCost).toBe(0);
    expect(res.body.data.approvedBy).toBeUndefined();
    expect(res.body.data.approvedAt).toBeUndefined();
    expect(res.body.data.completionDate).toBeUndefined();
    expect(res.body.data.conditionAfter).toBeUndefined();
  });

  test('existing update workflow still allows setting repairCost legitimately after creation', async () => {
    const itemId = await createItemInWarehouse();
    const job = await createJob(itemId);
    const res = await request(app)
      .put(`/api/refurbishments/${job._id}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ repairCost: 1500 });
    expect(res.status).toBe(200);
    expect(res.body.data.repairCost).toBe(1500);
  });
});
