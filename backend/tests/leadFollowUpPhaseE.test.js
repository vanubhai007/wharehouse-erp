const request = require('supertest');
// Sales Agent creation uses a transaction (see salesAgentController.createAgent).
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const SalesInquiry = require('../models/SalesInquiry');

let app;
let adminToken;
let staffToken; // Warehouse Staff - has no salesInquiries edit permission (known-blocked role, same as salesInquiryWorkflow.test.js)
let agentAToken, agentARecordId;
let agentBToken, agentBRecordId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phasee.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@phasee.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffToken = (await request(app).post('/api/auth/login').send({ email: 'staff@phasee.com', password: 'StaffPass123' })).body.data.token;

  const agentA = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase E Agent A', email: 'phaseeagenta@phasee.com', password: 'AgentPass123', commissionPercent: 10 });
  agentARecordId = agentA.body.data._id;
  agentAToken = (await request(app).post('/api/auth/login').send({ email: 'phaseeagenta@phasee.com', password: 'AgentPass123' })).body.data.token;

  const agentB = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase E Agent B', email: 'phaseeagentb@phasee.com', password: 'AgentPass123', commissionPercent: 10 });
  agentBRecordId = agentB.body.data._id;
  agentBToken = (await request(app).post('/api/auth/login').send({ email: 'phaseeagentb@phasee.com', password: 'AgentPass123' })).body.data.token;
}, 180000);

afterAll(async () => {
  await stopTestDb();
});

let counter = 0;
function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

async function createInquiryForAgent(agentRecordId) {
  const suffix = uniqueSuffix();
  const res = await request(app)
    .post('/api/sales-inquiries')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ contactName: 'Phase E Lead', phone: `9${suffix}`.slice(0, 10), productName: 'Generic Product', salesAgent: agentRecordId });
  await request(app).post(`/api/sales-inquiries/${res.body.data._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'Waiting for Stock' });
  return res.body.data._id;
}

// Office-side follow-up-outcome endpoint.
test('an authorized office role can record a follow-up outcome with timestamp and responsible user', async () => {
  const id = await createInquiryForAgent(agentARecordId);
  const res = await request(app)
    .post(`/api/sales-inquiries/${id}/follow-up-outcome`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ outcome: 'Contacted', notes: 'Called and left a message' });
  expect(res.status).toBe(200);
  expect(res.body.data.followUpOutcome).toBe('Contacted');
  expect(res.body.data.followUpAt).toBeTruthy();
  expect(res.body.data.notes).toBe('Called and left a message');

  const stored = await SalesInquiry.findById(id);
  expect(String(stored.followUpBy)).toBeTruthy();
});

test('an invalid outcome value is rejected with a clean 400', async () => {
  const id = await createInquiryForAgent(agentARecordId);
  const res = await request(app)
    .post(`/api/sales-inquiries/${id}/follow-up-outcome`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ outcome: 'Not A Real Outcome' });
  expect(res.status).toBe(400);
});

test('a role without salesInquiries edit permission cannot record a follow-up outcome', async () => {
  const id = await createInquiryForAgent(agentARecordId);
  const res = await request(app)
    .post(`/api/sales-inquiries/${id}/follow-up-outcome`)
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ outcome: 'Contacted' });
  expect(res.status).toBe(403);
});

// Sales Agent security boundary: the generic route is categorically blocked.
test('a Sales Agent cannot reach the generic sales-inquiries follow-up-outcome route at all', async () => {
  const id = await createInquiryForAgent(agentARecordId);
  const res = await request(app)
    .post(`/api/sales-inquiries/${id}/follow-up-outcome`)
    .set('Authorization', `Bearer ${agentAToken}`)
    .send({ outcome: 'Contacted' });
  expect(res.status).toBe(403);
});

// Agent Portal self-scoping.
test('a Sales Agent only sees their own attributed leads through the Agent Portal', async () => {
  const idA = await createInquiryForAgent(agentARecordId);
  const idB = await createInquiryForAgent(agentBRecordId);

  const leadsA = await request(app).get('/api/agent-portal/leads').set('Authorization', `Bearer ${agentAToken}`);
  expect(leadsA.status).toBe(200);
  const idsA = leadsA.body.data.map((l) => l._id);
  expect(idsA).toContain(idA);
  expect(idsA).not.toContain(idB);

  const leadsB = await request(app).get('/api/agent-portal/leads').set('Authorization', `Bearer ${agentBToken}`);
  const idsB = leadsB.body.data.map((l) => l._id);
  expect(idsB).toContain(idB);
  expect(idsB).not.toContain(idA);
});

test('a Sales Agent cannot record a follow-up outcome on another agent\'s lead (404, not revealed)', async () => {
  const idA = await createInquiryForAgent(agentARecordId);
  const res = await request(app)
    .post(`/api/agent-portal/leads/${idA}/follow-up-outcome`)
    .set('Authorization', `Bearer ${agentBToken}`)
    .send({ outcome: 'Interested' });
  expect(res.status).toBe(404);

  const unchanged = await SalesInquiry.findById(idA);
  expect(unchanged.followUpOutcome).toBeFalsy();
});

test('a Sales Agent can record a follow-up outcome on their own lead', async () => {
  const idA = await createInquiryForAgent(agentARecordId);
  const res = await request(app)
    .post(`/api/agent-portal/leads/${idA}/follow-up-outcome`)
    .set('Authorization', `Bearer ${agentAToken}`)
    .send({ outcome: 'Interested', notes: 'Customer wants to proceed' });
  expect(res.status).toBe(200);
  expect(res.body.data.followUpOutcome).toBe('Interested');

  const stored = await SalesInquiry.findById(idA);
  expect(stored.followUpOutcome).toBe('Interested');
});
