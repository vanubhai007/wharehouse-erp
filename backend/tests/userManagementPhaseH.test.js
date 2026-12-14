const request = require('supertest');
// Sales Agent creation uses a transaction (see salesAgentController.createAgent).
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const { resetRateLimits } = require('../middleware/rateLimit');

let app;
let User;
let AuditLog;
let adminToken;
let adminId;
let permanentAdmin2Id;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');
  User = require('../models/User');
  AuditLog = require('../models/AuditLog');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phaseh.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;
  adminId = admin.body.data.user._id;

  // A second, permanently-active Admin so the rest of this file's tests
  // (other than 6a, which deliberately constructs the sole-admin scenario
  // itself) exercise the plain self-restriction messages, not the more
  // severe last-active-Admin one - both are correct, but only when exactly
  // one Admin is active does the last-admin message correctly take
  // precedence (see the ordering comment in userController.updateUser).
  const admin2 = await request(app)
    .post('/api/users')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Admin Two', email: 'admin2-permanent@phaseh.com', password: 'AdminTwoPass123', role: 'Admin' });
  expect(admin2.status).toBe(201);
  permanentAdmin2Id = admin2.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

beforeEach(() => resetRateLimits());

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

const asAdmin = (req) => req.set('Authorization', `Bearer ${adminToken}`);
const asToken = (req, token) => req.set('Authorization', `Bearer ${token}`);
const me = (token) => asToken(request(app).get('/api/auth/me'), token);
const login = (creds) => request(app).post('/api/auth/login').send(creds);

async function createStaffUser(role = 'Warehouse Staff') {
  const suffix = uniqueSuffix();
  const email = `staff${suffix}@phaseh.com`;
  const password = 'StaffPass123';
  const created = await asAdmin(request(app).post('/api/users')).send({ name: `Staff ${suffix}`, email, password, role });
  expect(created.status).toBe(201);
  const loginRes = await login({ email, password });
  return { id: created.body.data._id, email, password, token: loginRes.body.data.token };
}

async function createAdminUser() {
  const suffix = uniqueSuffix();
  const email = `admin${suffix}@phaseh.com`;
  const password = 'AdminPass123';
  const created = await asAdmin(request(app).post('/api/users')).send({ name: `Admin ${suffix}`, email, password, role: 'Admin' });
  expect(created.status).toBe(201);
  const loginRes = await login({ email, password });
  return { id: created.body.data._id, email, password, token: loginRes.body.data.token };
}

// -----------------------------------------------------------------------
// 1/2. Sales Agent role excluded from the generic Users endpoints
// -----------------------------------------------------------------------

test('1. generic user creation rejects role Sales Agent', async () => {
  const suffix = uniqueSuffix();
  const res = await asAdmin(request(app).post('/api/users')).send({ name: 'X', email: `sa${suffix}@phaseh.com`, password: 'Password123', role: 'Sales Agent' });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/Sales Agent/);
  expect(await User.findOne({ email: `sa${suffix}@phaseh.com` })).toBeNull();
});

test('2. generic user role change rejects Sales Agent, in both directions', async () => {
  const staff = await createStaffUser();
  const toAgent = await asAdmin(request(app).put(`/api/users/${staff.id}`)).send({ role: 'Sales Agent' });
  expect(toAgent.status).toBe(400);
  expect(toAgent.body.message).toMatch(/Sales Agent/);

  // Create a real agent (via the correct workflow) and confirm its linked
  // User cannot be re-roled away from Sales Agent through this endpoint either.
  const agentSuffix = uniqueSuffix();
  const agentRes = await asAdmin(request(app).post('/api/sales-agents')).send({ name: 'Agent X', email: `agentx${agentSuffix}@phaseh.com`, password: 'AgentPass123', commissionPercent: 10 });
  expect(agentRes.status).toBe(201);
  const agentUserId = (await User.findOne({ agentId: agentRes.body.data.agentId }))._id;
  const awayFromAgent = await asAdmin(request(app).put(`/api/users/${agentUserId}`)).send({ role: 'Warehouse Staff' });
  expect(awayFromAgent.status).toBe(400);
  expect(awayFromAgent.body.message).toMatch(/Sales Agent/);
});

test('3. Sales Agent creation through the existing /api/sales-agents workflow still works end-to-end', async () => {
  const suffix = uniqueSuffix();
  const res = await asAdmin(request(app).post('/api/sales-agents')).send({ name: 'Agent Y', email: `agenty${suffix}@phaseh.com`, password: 'AgentPass123', commissionPercent: 12 });
  expect(res.status).toBe(201);
  expect(res.body.data.agentId).toBeTruthy();

  const linkedUser = await User.findOne({ agentId: res.body.data.agentId });
  expect(linkedUser).toBeTruthy();
  expect(linkedUser.role).toBe('Sales Agent');

  const agentLogin = await login({ agentId: res.body.data.agentId, password: 'AgentPass123' });
  expect(agentLogin.status).toBe(200);
  const dashboard = await asToken(request(app).get('/api/agent-portal/dashboard'), agentLogin.body.data.token);
  expect(dashboard.status).toBe(200);
});

// -----------------------------------------------------------------------
// 4/5/6. Self-protection and last-active-Admin protection
// -----------------------------------------------------------------------

test('4. Admin cannot deactivate their own account through PUT /api/users/:id', async () => {
  const res = await asAdmin(request(app).put(`/api/users/${adminId}`)).send({ isActive: false });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/cannot deactivate your own account/);
  expect((await User.findById(adminId)).isActive).toBe(true);
});

test('5. Admin cannot downgrade their own role', async () => {
  const res = await asAdmin(request(app).put(`/api/users/${adminId}`)).send({ role: 'Accounts' });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/cannot change your own role/);
  expect((await User.findById(adminId)).role).toBe('Admin');
});

test('6a. the sole active Admin cannot be deactivated or downgraded (the last-admin rule, not merely the self rule)', async () => {
  // The last-admin count is global, so becoming the sole active Admin here
  // means deactivating every OTHER currently-active Admin in the whole
  // test database (the bootstrap admin, the permanent second admin, and a
  // fresh B created for this test) - all via A's own token, since A acting
  // on someone else is never restricted by the self-guards.
  const a = await createAdminUser();
  const b = await createAdminUser();
  for (const id of [adminId, permanentAdmin2Id, b.id]) {
    const res = await asToken(request(app).post(`/api/users/${id}/deactivate`), a.token);
    expect(res.status).toBe(200);
  }

  try {
    // Now A is the sole active Admin in the system. The only account that
    // can ever actually BE that sole active Admin while also being
    // reachable by this Admin-only route is the caller themselves - there
    // is no other active Admin left who could attempt this. The guard is
    // still implemented generally (see assertLastActiveAdminSafe), and is
    // exercised here via the only path the self-guards leave reachable,
    // with the last-admin-specific message (not the plainer self-message)
    // proving it is the more specific rule that actually fired.
    const deactivate = await asToken(request(app).put(`/api/users/${a.id}`), a.token).send({ isActive: false });
    expect(deactivate.status).toBe(400);
    expect(deactivate.body.message).toMatch(/last active Admin/);

    const downgrade = await asToken(request(app).put(`/api/users/${a.id}`), a.token).send({ role: 'Accounts' });
    expect(downgrade.status).toBe(400);
    expect(downgrade.body.message).toMatch(/last active Admin/);
  } finally {
    // Restore global state for every later test in this file, regardless
    // of whether the assertions above passed.
    for (const id of [adminId, permanentAdmin2Id]) {
      await asToken(request(app).put(`/api/users/${id}`), a.token).send({ isActive: true });
    }
  }
});

test('6b. with two active Admins, one deactivating the OTHER is correctly allowed (one Admin remains active)', async () => {
  const admin2 = await createAdminUser();
  const res = await asAdmin(request(app).post(`/api/users/${admin2.id}/deactivate`));
  expect(res.status).toBe(200);
  expect((await User.findById(admin2.id)).isActive).toBe(false);
});

// -----------------------------------------------------------------------
// 7. Activate
// -----------------------------------------------------------------------

test('7. Admin can activate an inactive user', async () => {
  const staff = await createStaffUser();
  await asAdmin(request(app).post(`/api/users/${staff.id}/deactivate`));
  expect((await User.findById(staff.id)).isActive).toBe(false);

  const res = await asAdmin(request(app).put(`/api/users/${staff.id}`)).send({ isActive: true });
  expect(res.status).toBe(200);
  expect(res.body.data.isActive).toBe(true);
  expect((await User.findById(staff.id)).isActive).toBe(true);
});

// -----------------------------------------------------------------------
// 8/9. forceChange on Admin-initiated reset
// -----------------------------------------------------------------------

test('8. Admin reset with forceChange false (or omitted) leaves mustChangePassword false', async () => {
  const staff = await createStaffUser();
  const res = await asAdmin(request(app).post(`/api/users/${staff.id}/reset-password`)).send({ password: 'ResetPass111' });
  expect(res.status).toBe(200);
  expect(res.body.data.mustChangePassword).toBe(false);
  expect((await User.findById(staff.id)).mustChangePassword).toBe(false);
});

test('9. Admin reset with forceChange true sets mustChangePassword true', async () => {
  const staff = await createStaffUser();
  const res = await asAdmin(request(app).post(`/api/users/${staff.id}/reset-password`)).send({ password: 'ResetPass222', forceChange: true });
  expect(res.status).toBe(200);
  expect(res.body.data.mustChangePassword).toBe(true);
  expect((await User.findById(staff.id)).mustChangePassword).toBe(true);
});

// -----------------------------------------------------------------------
// 10/11/12/13. Forced-change blocking, allowlist, completion, invalidation
// -----------------------------------------------------------------------

describe('forced password change end-to-end', () => {
  let staff;
  let tempToken;

  beforeAll(async () => {
    staff = await createStaffUser();
    await asAdmin(request(app).post(`/api/users/${staff.id}/reset-password`)).send({ password: 'TempPass333', forceChange: true });
    const loginRes = await login({ email: staff.email, password: 'TempPass333' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.mustChangePassword).toBe(true);
    tempToken = loginRes.body.data.token;
  });

  test('10. a forced-change user cannot access a normal protected API', async () => {
    const res = await asToken(request(app).get('/api/items'), tempToken);
    expect(res.status).toBe(403);
    expect(res.body.details).toEqual({ code: 'MUST_CHANGE_PASSWORD' });
  });

  test('11. a forced-change user can still reach GET /api/auth/me and POST /api/auth/change-password', async () => {
    const meRes = await me(tempToken);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.mustChangePassword).toBe(true);

    // A deliberately-wrong request to change-password (missing newPassword)
    // still reaches validation (400, not 403) - proving the path itself is
    // allowed, not merely accidentally permissive.
    const bad = await asToken(request(app).post('/api/auth/change-password'), tempToken).send({});
    expect(bad.status).toBe(400);
  });

  test('12/13. completing the forced change clears the flag and invalidates the temporary-password token', async () => {
    const change = await asToken(request(app).post('/api/auth/change-password'), tempToken).send({ newPassword: 'FinalPass444' });
    expect(change.status).toBe(200);
    expect(change.body.data.user.mustChangePassword).toBe(false);
    const newToken = change.body.data.token;

    // 13: the temporary-password-issued token (tempToken) no longer works at all.
    const oldStillWorks = await me(tempToken);
    expect(oldStillWorks.status).toBe(401);

    // 12: normal app use now works with the fresh token.
    const items = await asToken(request(app).get('/api/items'), newToken);
    expect(items.status).toBe(200);

    expect((await User.findById(staff.id)).mustChangePassword).toBe(false);

    const auditEntry = await AuditLog.findOne({ entityType: 'User', entityId: staff.id, action: 'FORCE_PASSWORD_CHANGE_COMPLETED' });
    expect(auditEntry).toBeTruthy();
  });
});

// -----------------------------------------------------------------------
// 14. Voluntary change still requires current password
// -----------------------------------------------------------------------

test('14. a normal (non-forced) password change requires the current password', async () => {
  const staff = await createStaffUser();
  const wrong = await asToken(request(app).post('/api/auth/change-password'), staff.token).send({ currentPassword: 'WrongOne', newPassword: 'NewVoluntary555' });
  expect(wrong.status).toBe(401);

  const right = await asToken(request(app).post('/api/auth/change-password'), staff.token).send({ currentPassword: staff.password, newPassword: 'NewVoluntary555' });
  expect(right.status).toBe(200);
  expect(right.body.data.user.mustChangePassword).toBe(false);

  const freshLogin = await login({ email: staff.email, password: 'NewVoluntary555' });
  expect(freshLogin.status).toBe(200);
});

// -----------------------------------------------------------------------
// 15/16. Passwords/hashes never exposed; audit never carries secrets
// -----------------------------------------------------------------------

test('15. passwords and hashes are never returned by the user-management APIs', async () => {
  const staff = await createStaffUser();
  const list = await asAdmin(request(app).get('/api/users'));
  const get = await asAdmin(request(app).get(`/api/users/${staff.id}`));
  const created = await asAdmin(request(app).post('/api/users')).send({ name: 'Check', email: `check${uniqueSuffix()}@phaseh.com`, password: 'CheckPass123', role: 'Warehouse Staff' });

  for (const body of [...list.body.data, get.body.data, created.body.data]) {
    expect(body.password).toBeUndefined();
    expect(body.emailVerification).toBeUndefined();
  }
});

test('16. audit logging records resets and role changes without ever carrying the password', async () => {
  const staff = await createStaffUser();
  await asAdmin(request(app).post(`/api/users/${staff.id}/reset-password`)).send({ password: 'AuditCheck666', forceChange: true });
  await asAdmin(request(app).put(`/api/users/${staff.id}`)).send({ role: 'Accounts' });

  const entries = await AuditLog.find({ entityType: 'User', entityId: staff.id }).lean();
  expect(entries.some((e) => e.action === 'ADMIN_PASSWORD_RESET')).toBe(true);
  expect(entries.some((e) => e.action === 'UPDATE' && e.toValue?.role === 'Accounts')).toBe(true);
  const serialized = JSON.stringify(entries);
  expect(serialized).not.toContain('AuditCheck666');
  expect(serialized.toLowerCase()).not.toContain('password":"');
});

// -----------------------------------------------------------------------
// 17/18/19. Support number
// -----------------------------------------------------------------------

test('17. Admin can update customerSupportPhone via Settings', async () => {
  const res = await asAdmin(request(app).put('/api/settings')).send({ customerSupportPhone: '+91-9123456780' });
  expect(res.status).toBe(200);
  expect(res.body.data.customerSupportPhone).toBe('+91-9123456780');
});

test('18/19. the Agent Portal returns the same Admin-configured support number for every agent, and existing dashboard data stays intact', async () => {
  await asAdmin(request(app).put('/api/settings')).send({ customerSupportPhone: '+91-9000011111' });

  const suffixA = uniqueSuffix();
  const agentA = await asAdmin(request(app).post('/api/sales-agents')).send({ name: 'Support Agent A', email: `supporta${suffixA}@phaseh.com`, password: 'AgentPass123', commissionPercent: 8 });
  const loginA = await login({ agentId: agentA.body.data.agentId, password: 'AgentPass123' });
  const dashA = await asToken(request(app).get('/api/agent-portal/dashboard'), loginA.body.data.token);
  expect(dashA.status).toBe(200);
  expect(dashA.body.data.customerSupportPhone).toBe('+91-9000011111');
  // 19: the rest of the existing dashboard shape is unaffected.
  expect(dashA.body.data.agent.agentId).toBe(agentA.body.data.agentId);
  expect(dashA.body.data.agent.commissionPercent).toBe(8);
  expect(Array.isArray(dashA.body.data.assignedItems)).toBe(true);

  const suffixB = uniqueSuffix();
  const agentB = await asAdmin(request(app).post('/api/sales-agents')).send({ name: 'Support Agent B', email: `supportb${suffixB}@phaseh.com`, password: 'AgentPass123', commissionPercent: 15 });
  const loginB = await login({ agentId: agentB.body.data.agentId, password: 'AgentPass123' });
  const dashB = await asToken(request(app).get('/api/agent-portal/dashboard'), loginB.body.data.token);
  expect(dashB.body.data.customerSupportPhone).toBe('+91-9000011111');
});
