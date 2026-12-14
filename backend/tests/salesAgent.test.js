const request = require('supertest');
const mongoose = require('mongoose');
// createAgent uses a transaction (Payment/BuyerAdvanceLedgerEntry pattern),
// so this file needs the replica-set-backed harness, not plain testUtils.js.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let staffToken;
let staffUserId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@agents.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  const staff = await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff', email: 'staff@agents.com', password: 'StaffPass123', role: 'Warehouse Staff' });
  staffUserId = staff.body.data._id;
  const staffLogin = await request(app).post('/api/auth/login').send({ email: 'staff@agents.com', password: 'StaffPass123' });
  staffToken = staffLogin.body.data.token;
}, 120000);

afterAll(async () => {
  await stopTestDb();
});

test('Admin creates a Sales Agent with a generated Agent ID and linked login', async () => {
  const res = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Agent One', email: 'agent1@agents.com', password: 'AgentPass123', commissionPercent: 5 });

  expect(res.status).toBe(201);
  expect(res.body.data.agentId).toMatch(/^AGT-\d{5}$/);
  expect(res.body.data.commissionPercent).toBe(5);
  expect(res.body.data.user).toBeTruthy();
});

test('the new agent can log in with Agent ID + password, and receives role Sales Agent', async () => {
  await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Agent Two', email: 'agent2@agents.com', password: 'AgentPass123', commissionPercent: 7 });

  const agentList = await request(app).get('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`);
  const agentTwo = agentList.body.data.find((a) => a.name === 'Agent Two');

  const login = await request(app).post('/api/auth/login').send({ agentId: agentTwo.agentId, password: 'AgentPass123' });
  expect(login.status).toBe(200);
  expect(login.body.data.user.role).toBe('Sales Agent');
  expect(login.body.data.token).toBeTruthy();
});

test('login requires either email or agentId, not neither', async () => {
  const res = await request(app).post('/api/auth/login').send({ password: 'whatever123' });
  expect(res.status).toBe(400);
});

test('a non-Admin cannot create a Sales Agent', async () => {
  const res = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ name: 'Agent Three', email: 'agent3@agents.com', password: 'AgentPass123', commissionPercent: 5 });
  expect(res.status).toBe(403);
});

test('commission rate changes are blocked for ordinary staff, but work once Admin grants the permission - and the grant is never automatic', async () => {
  const created = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Agent Four', email: 'agent4@agents.com', password: 'AgentPass123', commissionPercent: 10 });
  const agentRecordId = created.body.data._id;

  // Ordinary staff, no permission granted: blocked.
  const blocked = await request(app)
    .put(`/api/sales-agents/${agentRecordId}/commission`)
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ commissionPercent: 12 });
  expect(blocked.status).toBe(403);

  // Admin grants the permission to this one staff member only.
  const grant = await request(app)
    .put(`/api/users/${staffUserId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ canManageCommissions: true });
  expect(grant.status).toBe(200);

  // Same staff member, now permitted.
  const allowed = await request(app)
    .put(`/api/sales-agents/${agentRecordId}/commission`)
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ commissionPercent: 12 });
  expect(allowed.status).toBe(200);
  expect(allowed.body.data.commissionPercent).toBe(12);
});

test('a brand-new staff account never has commission permission by default', async () => {
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Staff Two', email: 'staff2@agents.com', password: 'StaffPass123', role: 'Accounts' });
  const login = await request(app).post('/api/auth/login').send({ email: 'staff2@agents.com', password: 'StaffPass123' });
  const token = login.body.data.token;

  const created = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Agent Five', email: 'agent5@agents.com', password: 'AgentPass123', commissionPercent: 8 });

  const res = await request(app)
    .put(`/api/sales-agents/${created.body.data._id}/commission`)
    .set('Authorization', `Bearer ${token}`)
    .send({ commissionPercent: 9 });
  expect(res.status).toBe(403);
});

// ---------------------------------------------------------------------------
// Phase Y: Admin-only Sales Agent Profile Management (profile edit, Login ID
// permanence, password set/reset, account activation, and data-integrity
// around the SalesAgent<->User link and other modules that reference it).
// ---------------------------------------------------------------------------

async function createAgentFull(overrides = {}) {
  const email = `py-${Date.now()}-${Math.random()}@agents.com`;
  const res = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Phase Y Agent', email, password: 'AgentPass123', commissionPercent: 6, ...overrides });
  return res.body.data; // { _id, agentId, user, name, email, phone, commissionPercent, ... }
}

describe('Phase Y: Admin can view and edit a Sales Agent profile', () => {
  test('Admin can view a Sales Agent profile, including the permanent Login ID and account status', async () => {
    const agent = await createAgentFull();
    const res = await request(app).get(`/api/sales-agents/${agent._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.loginId).toBe(agent.agentId);
    expect(res.body.data.mustChangePassword).toBe(false);
    expect(res.body.data.isActive).toBe(true);
  });

  test('Admin can update permitted profile fields (name/phone/email/address)', async () => {
    const agent = await createAgentFull();
    const newEmail = `updated-${Date.now()}@agents.com`;
    const res = await request(app)
      .put(`/api/sales-agents/${agent._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Updated Agent Name', phone: '9811111111', email: newEmail, address: '12 Market Street' });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Updated Agent Name');
    expect(res.body.data.phone).toBe('9811111111');
    expect(res.body.data.email).toBe(newEmail);
    expect(res.body.data.address).toBe('12 Market Street');

    // The linked User record is kept in sync (name/phone/email were set in
    // sync at creation; an edit must not let them silently diverge).
    const User = require('../models/User');
    const linkedUser = await User.findById(agent.user);
    expect(linkedUser.name).toBe('Updated Agent Name');
    expect(linkedUser.phone).toBe('9811111111');
    expect(linkedUser.email).toBe(newEmail.toLowerCase());
  });

  test('the Login ID (agentId) can never be changed, even by a direct API request', async () => {
    const agent = await createAgentFull();
    const res = await request(app)
      .put(`/api/sales-agents/${agent._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Still Valid Name', agentId: 'AGT-99999' });
    expect(res.status).toBe(200);
    expect(res.body.data.agentId).toBe(agent.agentId); // unchanged

    const User = require('../models/User');
    const linkedUser = await User.findById(agent.user);
    expect(linkedUser.agentId).toBe(agent.agentId); // unchanged on the login record too

    // The original Login ID still works for login; the attempted new one does not exist.
    const login = await request(app).post('/api/auth/login').send({ agentId: agent.agentId, password: 'AgentPass123' });
    expect(login.status).toBe(200);
  });

  test('SalesAgent _id, User _id, and the 1:1 link between them are never altered by a profile edit', async () => {
    const agent = await createAgentFull();
    await request(app)
      .put(`/api/sales-agents/${agent._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Renamed Again', phone: '9822222222' });

    const SalesAgent = require('../models/SalesAgent');
    const reloaded = await SalesAgent.findById(agent._id);
    expect(String(reloaded._id)).toBe(String(agent._id));
    expect(String(reloaded.user)).toBe(String(agent.user));
  });

  test('duplicate email on profile edit follows the existing unique-email rule (409), not a silent overwrite', async () => {
    const agentOne = await createAgentFull();
    const agentTwo = await createAgentFull();
    const res = await request(app)
      .put(`/api/sales-agents/${agentTwo._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ email: agentOne.email });
    expect(res.status).toBe(409);
  });

  test('an unauthorized role cannot edit a Sales Agent profile', async () => {
    const agent = await createAgentFull();
    const res = await request(app)
      .put(`/api/sales-agents/${agent._id}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ name: 'Hijacked Name' });
    expect(res.status).toBe(403);

    const SalesAgent = require('../models/SalesAgent');
    const unchanged = await SalesAgent.findById(agent._id);
    expect(unchanged.name).toBe(agent.name);
  });
});

describe('Phase Y: Admin password set/reset for a Sales Agent', () => {
  test('Admin can reset a Sales Agent password; the new password authenticates and the old one no longer does', async () => {
    const agent = await createAgentFull();
    const reset = await request(app)
      .post(`/api/sales-agents/${agent._id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: 'BrandNewPass123' });
    expect(reset.status).toBe(200);
    expect(reset.body.data.mustChangePassword).toBe(false);

    const oldLogin = await request(app).post('/api/auth/login').send({ agentId: agent.agentId, password: 'AgentPass123' });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app).post('/api/auth/login').send({ agentId: agent.agentId, password: 'BrandNewPass123' });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.data.user.role).toBe('Sales Agent');
  });

  test('the new password is hashed, never stored or returned in plaintext', async () => {
    const agent = await createAgentFull();
    await request(app)
      .post(`/api/sales-agents/${agent._id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: 'HashedPass123' });

    const User = require('../models/User');
    const stored = await User.findById(agent.user).select('+password');
    expect(stored.password).not.toBe('HashedPass123');
    expect(stored.password.startsWith('$2')).toBe(true); // bcrypt hash prefix

    const profileRes = await request(app).get(`/api/sales-agents/${agent._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(profileRes.body.data.password).toBeUndefined();
  });

  test('forceChange=true requires the agent to change their password before using the Agent Portal, and change-password clears it', async () => {
    const agent = await createAgentFull();
    await request(app)
      .post(`/api/sales-agents/${agent._id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: 'TempPass123', forceChange: true });

    const login = await request(app).post('/api/auth/login').send({ agentId: agent.agentId, password: 'TempPass123' });
    expect(login.status).toBe(200);
    const agentToken = login.body.data.token;

    const blocked = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${agentToken}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.details.code).toBe('MUST_CHANGE_PASSWORD');

    const changed = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ newPassword: 'SelfChosenPass123' });
    expect(changed.status).toBe(200);

    const afterChange = await request(app)
      .get('/api/agent-portal/dashboard')
      .set('Authorization', `Bearer ${changed.body.data.token}`);
    expect(afterChange.status).toBe(200);
  });

  test('the password-reset audit log never carries the password or its hash', async () => {
    const agent = await createAgentFull();
    await request(app)
      .post(`/api/sales-agents/${agent._id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: 'SecretValue987', forceChange: true });

    const AuditLog = require('../models/AuditLog');
    const entries = await AuditLog.find({ entityType: 'SalesAgent', entityId: agent._id, action: 'ADMIN_PASSWORD_RESET' }).lean();
    expect(entries.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(entries);
    expect(serialized).not.toContain('SecretValue987');
    expect(serialized.toLowerCase()).not.toContain('"password"');
  });

  test('a non-Admin cannot reset a Sales Agent password, even with salesAgents edit permission', async () => {
    const agent = await createAgentFull();
    const res = await request(app)
      .post(`/api/sales-agents/${agent._id}/reset-password`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ password: 'ShouldNotWork123' });
    expect(res.status).toBe(403);
  });
});

describe('Phase Y: Account activation/deactivation', () => {
  test('deactivating a Sales Agent actually blocks login (fixes isActive previously being cosmetic-only)', async () => {
    const agent = await createAgentFull();
    const res = await request(app)
      .put(`/api/sales-agents/${agent._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(res.status).toBe(200);
    expect(res.body.data.isActive).toBe(false);

    const login = await request(app).post('/api/auth/login').send({ agentId: agent.agentId, password: 'AgentPass123' });
    expect(login.status).toBe(403);

    const User = require('../models/User');
    expect((await User.findById(agent.user)).isActive).toBe(false);
  });

  test('reactivating a Sales Agent restores login', async () => {
    const agent = await createAgentFull();
    await request(app).put(`/api/sales-agents/${agent._id}`).set('Authorization', `Bearer ${adminToken}`).send({ isActive: false });
    const res = await request(app).put(`/api/sales-agents/${agent._id}`).set('Authorization', `Bearer ${adminToken}`).send({ isActive: true });
    expect(res.status).toBe(200);

    const login = await request(app).post('/api/auth/login').send({ agentId: agent.agentId, password: 'AgentPass123' });
    expect(login.status).toBe(200);
  });
});

describe('Phase Y: data integrity - profile edits and password resets never disturb other modules', () => {
  test('Customer-Agent linking is unaffected by a Sales Agent profile edit', async () => {
    const agent = await createAgentFull();
    const customer = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Phase Y Linked Customer', phone: '9833333333', salesAgent: agent._id });
    expect(customer.status).toBe(201);

    await request(app).put(`/api/sales-agents/${agent._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Renamed For Link Test' });

    const Customer = require('../models/Customer');
    const reloaded = await Customer.findById(customer.body.data._id);
    expect(String(reloaded.salesAgent)).toBe(String(agent._id));
  });

  test('an existing AgentCommission record keeps its frozen snapshot values after the agent is renamed, re-passworded and later commission-rate-changed', async () => {
    const agent = await createAgentFull({ commissionPercent: 5 });
    const AgentCommission = require('../models/AgentCommission');
    const commission = await AgentCommission.create({
      agent: agent._id,
      item: new mongoose.Types.ObjectId(),
      saleProposal: new mongoose.Types.ObjectId(),
      invoice: new mongoose.Types.ObjectId(),
      goodsValue: 10000,
      commissionPercent: 5,
      commissionAmount: 500,
      status: 'Pending',
    });

    await request(app).put(`/api/sales-agents/${agent._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Renamed Commission Agent' });
    await request(app).post(`/api/sales-agents/${agent._id}/reset-password`).set('Authorization', `Bearer ${adminToken}`).send({ password: 'PostCommissionPass1' });
    await request(app).put(`/api/sales-agents/${agent._id}/commission`).set('Authorization', `Bearer ${adminToken}`).send({ commissionPercent: 15 });

    const reloaded = await AgentCommission.findById(commission._id);
    expect(reloaded.goodsValue).toBe(10000);
    expect(reloaded.commissionPercent).toBe(5); // frozen snapshot, unaffected by the later rate change
    expect(reloaded.commissionAmount).toBe(500);
    expect(String(reloaded.agent)).toBe(String(agent._id));
  });

  test('the Agent Portal login path remains fully functional after a profile edit and a password reset', async () => {
    const agent = await createAgentFull();
    await request(app).put(`/api/sales-agents/${agent._id}`).set('Authorization', `Bearer ${adminToken}`).send({ phone: '9844444444', address: 'New Address' });
    await request(app).post(`/api/sales-agents/${agent._id}/reset-password`).set('Authorization', `Bearer ${adminToken}`).send({ password: 'PortalStillWorks1' });

    const login = await request(app).post('/api/auth/login').send({ agentId: agent.agentId, password: 'PortalStillWorks1' });
    expect(login.status).toBe(200);
    const dashboard = await request(app).get('/api/agent-portal/dashboard').set('Authorization', `Bearer ${login.body.data.token}`);
    expect(dashboard.status).toBe(200);
  });
});
