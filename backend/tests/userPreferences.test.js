const request = require('supertest');
// Sales Agent creation (used by createAgentUser below, for the "all seven
// roles" test) uses a transaction - needs the replica-set harness, same
// reason every other test file creating a Sales Agent already uses it.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let registerResponseUser;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@userprefs.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;
  registerResponseUser = admin.body.data.user; // captured here - register() only ever succeeds once per database
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function createRoleUser(name, email, role) {
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name, email, password: 'RolePass123', role });
  const login = await request(app).post('/api/auth/login').send({ email, password: 'RolePass123' });
  return login.body.data.token;
}

async function createAgentUser(name, email) {
  const agent = await request(app)
    .post('/api/sales-agents')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name, email, password: 'AgentPass123', commissionPercent: 10 });
  // A Sales Agent logs in with their Agent ID, not email (see loginValidator).
  const login = await request(app).post('/api/auth/login').send({ agentId: agent.body.data.agentId, password: 'AgentPass123' });
  return { token: login.body.data.token, agentRecordId: agent.body.data._id };
}

test('theme-only update does not touch language', async () => {
  const token = await createRoleUser('WM User', 'wm@userprefs.com', 'Warehouse Manager');
  const res = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({ theme: 'dark' });
  expect(res.status).toBe(200);
  expect(res.body.data.themePreference).toBe('dark');
  expect(res.body.data.languagePreference).toBe('en'); // unchanged default
});

test('language-only update does not touch theme', async () => {
  const token = await createRoleUser('WS User', 'ws@userprefs.com', 'Warehouse Staff');
  const res = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({ language: 'hi' });
  expect(res.status).toBe(200);
  expect(res.body.data.languagePreference).toBe('hi');
  expect(res.body.data.themePreference).toBe('light'); // unchanged default
});

test('both preferences can be updated together in one request', async () => {
  const token = await createRoleUser('Accounts User', 'accounts@userprefs.com', 'Accounts');
  const res = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({ theme: 'dark', language: 'gu' });
  expect(res.status).toBe(200);
  expect(res.body.data.themePreference).toBe('dark');
  expect(res.body.data.languagePreference).toBe('gu');
});

test('an invalid theme value returns 400', async () => {
  const token = await createRoleUser('SM User', 'sm@userprefs.com', 'Sales/Buyer Manager');
  const res = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({ theme: 'blue' });
  expect(res.status).toBe(400);
});

test('an invalid language value returns 400', async () => {
  const token = await createRoleUser('OA User', 'oa@userprefs.com', 'Owner/Approver');
  const res = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({ language: 'fr' });
  expect(res.status).toBe(400);
});

test('an invalid theme alongside a valid language causes no partial update - the whole request is rejected', async () => {
  const token = await createRoleUser('Partial User', 'partial@userprefs.com', 'Admin');
  const res = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({ theme: 'neon', language: 'hi' });
  expect(res.status).toBe(400);

  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
  expect(me.body.data.themePreference).toBe('light'); // unchanged
  expect(me.body.data.languagePreference).toBe('en'); // the valid field was NOT applied either - whole request rejected atomically
});

test('an empty request body returns 400', async () => {
  const token = await createRoleUser('Empty User', 'empty@userprefs.com', 'Admin');
  const res = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({});
  expect(res.status).toBe(400);
});

test('a missing or invalid token returns 401', async () => {
  const noToken = await request(app).put('/api/auth/preferences').send({ theme: 'dark' });
  expect(noToken.status).toBe(401);
  const badToken = await request(app).put('/api/auth/preferences').set('Authorization', 'Bearer not-a-real-token').send({ theme: 'dark' });
  expect(badToken.status).toBe(401);
});

test('all seven roles can update their own preferences, including Sales Agent', async () => {
  const roles = [
    ['Admin Role User', 'admin-role@userprefs.com', 'Admin'],
    ['WM Role User', 'wm-role@userprefs.com', 'Warehouse Manager'],
    ['WS Role User', 'ws-role@userprefs.com', 'Warehouse Staff'],
    ['Accounts Role User', 'accounts-role@userprefs.com', 'Accounts'],
    ['SM Role User', 'sm-role@userprefs.com', 'Sales/Buyer Manager'],
    ['OA Role User', 'oa-role@userprefs.com', 'Owner/Approver'],
  ];
  for (const [name, email, role] of roles) {
    const token = await createRoleUser(name, email, role);
    const res = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({ theme: 'dark' });
    expect(res.status).toBe(200);
  }

  const { token: agentToken } = await createAgentUser('Agent Role User', 'agent-role@userprefs.com');
  const agentRes = await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${agentToken}`).send({ theme: 'dark' });
  expect(agentRes.status).toBe(200);
  expect(agentRes.body.data.themePreference).toBe('dark');
});

test('a userId/id field in the request body cannot be used to modify another user\'s preferences', async () => {
  const userA = await createRoleUser('Victim User', 'victim@userprefs.com', 'Admin');
  const meA = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${userA}`);
  const victimId = meA.body.data._id;

  const userB = await createRoleUser('Attacker User', 'attacker@userprefs.com', 'Admin');
  await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${userB}`).send({ theme: 'dark', userId: victimId, id: victimId });

  const victimAfter = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${userA}`);
  expect(victimAfter.body.data.themePreference).toBe('light'); // victim's own preference untouched

  const attackerAfter = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${userB}`);
  expect(attackerAfter.body.data.themePreference).toBe('dark'); // only the caller's own record was updated
});

test('an existing user with no stored preference receives the light/en defaults', async () => {
  const token = await createRoleUser('Default User', 'default@userprefs.com', 'Admin');
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
  expect(me.body.data.themePreference).toBe('light');
  expect(me.body.data.languagePreference).toBe('en');
});

test('/me returns both preferences', async () => {
  const token = await createRoleUser('Me Check User', 'mecheck@userprefs.com', 'Admin');
  await request(app).put('/api/auth/preferences').set('Authorization', `Bearer ${token}`).send({ theme: 'dark', language: 'gu' });
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
  expect(me.body.data.themePreference).toBe('dark');
  expect(me.body.data.languagePreference).toBe('gu');
});

test('the login response returns both preferences', async () => {
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Login Check User', email: 'logincheck@userprefs.com', password: 'RolePass123', role: 'Admin' });
  const login = await request(app).post('/api/auth/login').send({ email: 'logincheck@userprefs.com', password: 'RolePass123' });
  expect(login.body.data.user.themePreference).toBe('light');
  expect(login.body.data.user.languagePreference).toBe('en');
});

test('the registration response returns both preferences (first-admin bootstrap path)', () => {
  // register() only ever succeeds once per database (first-Admin bootstrap)
  // - that one call already happened in beforeAll, and its response was
  // captured there rather than consuming the slot a second time here.
  expect(registerResponseUser.themePreference).toBe('light');
  expect(registerResponseUser.languagePreference).toBe('en');
});

test('sensitive fields remain excluded from the safe user response alongside the new preference fields', async () => {
  const token = await createRoleUser('Safety Check User', 'safetycheck@userprefs.com', 'Admin');
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
  expect(me.body.data.password).toBeUndefined();
  expect(me.body.data.emailVerification).toBeUndefined();
  expect(me.body.data.themePreference).toBeDefined();
  expect(me.body.data.languagePreference).toBeDefined();
});
