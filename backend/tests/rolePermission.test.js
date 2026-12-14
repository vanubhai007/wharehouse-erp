const request = require('supertest');
const Item = require('../models/Item');
// Sales Agent creation and Payment creation both use a transaction - needs
// the replica-set harness, same reason every other test file exercising
// either of those two flows already uses it.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let wmToken; // Warehouse Manager
let wsToken; // Warehouse Staff
let accountsToken;
let smToken; // Sales/Buyer Manager
let oaToken; // Owner/Approver

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@rolepermission.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  async function createAndLogin(name, email, role) {
    await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name, email, password: 'RolePass123', role });
    const login = await request(app).post('/api/auth/login').send({ email, password: 'RolePass123' });
    return login.body.data.token;
  }
  wmToken = await createAndLogin('WM', 'wm@rolepermission.com', 'Warehouse Manager');
  wsToken = await createAndLogin('WS', 'ws@rolepermission.com', 'Warehouse Staff');
  accountsToken = await createAndLogin('Accounts', 'accounts@rolepermission.com', 'Accounts');
  smToken = await createAndLogin('SM', 'sm@rolepermission.com', 'Sales/Buyer Manager');
  oaToken = await createAndLogin('OA', 'oa@rolepermission.com', 'Owner/Approver');
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

// ---------------------------------------------------------------------
// Parity with the exact pre-D-2 hardcoded role sets, for a representative
// sample of the 11 migrated modules.
// ---------------------------------------------------------------------
describe('Seed parity with pre-existing hardcoded authorization', () => {
  test('customers: Admin/Warehouse Manager/Accounts can create, Warehouse Staff/Sales Manager/Owner Approver cannot', async () => {
    const allowed = [adminToken, wmToken, accountsToken];
    const denied = [wsToken, smToken, oaToken];
    for (const token of allowed) {
      const res = await request(app).post('/api/customers').set('Authorization', `Bearer ${token}`).send({ name: `Cust ${Date.now()}-${Math.random()}`, phone: '9000000001' });
      expect(res.status).toBe(201);
    }
    for (const token of denied) {
      const res = await request(app).post('/api/customers').set('Authorization', `Bearer ${token}`).send({ name: 'Should Fail', phone: '9000000002' });
      expect(res.status).toBe(403);
    }
  });

  test('buyers: Admin/Sales Manager can create, Warehouse Manager/Warehouse Staff/Accounts/Owner Approver cannot', async () => {
    const allowed = [adminToken, smToken];
    const denied = [wmToken, wsToken, accountsToken, oaToken];
    for (const token of allowed) {
      const res = await request(app).post('/api/buyers').set('Authorization', `Bearer ${token}`).send({ name: `Buyer ${Date.now()}-${Math.random()}`, phone: '9000000003' });
      expect(res.status).toBe(201);
    }
    for (const token of denied) {
      const res = await request(app).post('/api/buyers').set('Authorization', `Bearer ${token}`).send({ name: 'Should Fail', phone: '9000000004' });
      expect(res.status).toBe(403);
    }
  });

  test('sales agents: Admin-only, even Warehouse Manager cannot list', async () => {
    const asAdmin = await request(app).get('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`);
    expect(asAdmin.status).toBe(200);
    const asWm = await request(app).get('/api/sales-agents').set('Authorization', `Bearer ${wmToken}`);
    expect(asWm.status).toBe(403);
  });

  test('items: Admin/Warehouse Manager/Warehouse Staff can create, Accounts/Sales Manager/Owner Approver cannot', async () => {
    const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Item Test Owner', phone: '9000000005' });
    const allowed = [adminToken, wmToken, wsToken];
    const denied = [accountsToken, smToken, oaToken];
    for (const token of allowed) {
      const res = await request(app).post('/api/items').set('Authorization', `Bearer ${token}`).send({ name: `Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customer.body.data._id, purchaseCost: 100 });
      expect(res.status).toBe(201);
    }
    for (const token of denied) {
      const res = await request(app).post('/api/items').set('Authorization', `Bearer ${token}`).send({ name: 'Should Fail', category: 'Electronics', owner: customer.body.data._id, purchaseCost: 100 });
      expect(res.status).toBe(403);
    }
  });

  test('refurbishment approve stays hardcoded narrower than edit - Warehouse Staff can start/complete but not approve', async () => {
    const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Refurb Owner', phone: '9000000006' });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: `Refurb Item ${Date.now()}`, category: 'Electronics', owner: customer.body.data._id, purchaseCost: 100 });
    await Item.updateOne({ _id: item.body.data._id }, { status: 'Under Refurbishment' });
    const job = await request(app).post('/api/refurbishments').set('Authorization', `Bearer ${wsToken}`).send({ item: item.body.data._id, workDescription: 'test', assignedTo: 'Test Vendor', startDate: new Date().toISOString() });
    expect(job.status).toBe(201);
    const start = await request(app).post(`/api/refurbishments/${job.body.data._id}/start`).set('Authorization', `Bearer ${wsToken}`);
    expect(start.status).toBe(200);
    const complete = await request(app).post(`/api/refurbishments/${job.body.data._id}/complete`).set('Authorization', `Bearer ${wsToken}`).send({});
    expect(complete.status).toBe(200);
    const approveByStaff = await request(app).post(`/api/refurbishments/${job.body.data._id}/approve`).set('Authorization', `Bearer ${wsToken}`);
    expect(approveByStaff.status).toBe(403); // narrower than edit, stays hardcoded
    const approveByWm = await request(app).post(`/api/refurbishments/${job.body.data._id}/approve`).set('Authorization', `Bearer ${wmToken}`);
    expect(approveByWm.status).toBe(200);
  });

  test("buyer enquiries is a module separate from buyers - a role could differ, and today's identical seed values are independently stored", async () => {
    const res = await request(app).get('/api/permissions').set('Authorization', `Bearer ${adminToken}`);
    const smRow = res.body.data.find((r) => r.role === 'Sales/Buyer Manager');
    const buyers = smRow.modules.find((m) => m.module === 'buyers');
    const enquiries = smRow.modules.find((m) => m.module === 'buyerEnquiries');
    expect(buyers).toBeTruthy();
    expect(enquiries).toBeTruthy();
    expect(buyers.module).not.toBe(enquiries.module);
  });
});

// ---------------------------------------------------------------------
// Sales Agent exclusion
// ---------------------------------------------------------------------
describe('Sales Agent exclusion', () => {
  test('Sales Agent has no RolePermission document at all', async () => {
    const res = await request(app).get('/api/permissions').set('Authorization', `Bearer ${adminToken}`);
    expect(res.body.data.find((r) => r.role === 'Sales Agent')).toBeUndefined();
  });

  test('a Sales Agent still cannot reach any migrated module route - blocked by the existing allowlist before authorizeModule ever runs', async () => {
    const agent = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Isolation Agent', email: `isoagent${Date.now()}@rolepermission.com`, password: 'AgentPass123', commissionPercent: 10 });
    const login = await request(app).post('/api/auth/login').send({ agentId: agent.body.data.agentId, password: 'AgentPass123' });
    const res = await request(app).get('/api/customers').set('Authorization', `Bearer ${login.body.data.token}`);
    expect(res.status).toBe(403);
  });

  test('PUT /api/permissions rejects "Sales Agent" as an invalid role', async () => {
    const res = await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'Sales Agent', modules: [] });
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------
// Grant / revoke, Single vs Bulk Delete independence, cache invalidation
// ---------------------------------------------------------------------
describe('Permission grant/revoke and cache invalidation', () => {
  test('revoking Warehouse Manager\'s customers.create takes effect immediately on the next request (cache invalidation)', async () => {
    const before = await request(app).post('/api/customers').set('Authorization', `Bearer ${wmToken}`).send({ name: 'Before Revoke', phone: '9000000007' });
    expect(before.status).toBe(201);

    const current = await request(app).get('/api/permissions').set('Authorization', `Bearer ${adminToken}`);
    const wmRow = current.body.data.find((r) => r.role === 'Warehouse Manager');
    const updatedModules = wmRow.modules.map((m) => (m.module === 'customers' ? { ...m, create: false } : m));
    const update = await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'Warehouse Manager', modules: updatedModules });
    expect(update.status).toBe(200);

    const after = await request(app).post('/api/customers').set('Authorization', `Bearer ${wmToken}`).send({ name: 'After Revoke', phone: '9000000008' });
    expect(after.status).toBe(403); // no restart, no manual cache clear - took effect on the very next request

    // restore, so later tests in this file are unaffected
    const restoreModules = wmRow.modules;
    await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'Warehouse Manager', modules: restoreModules });
  });

  test('granting Owner/Approver customers.bulkDelete does not also grant singleDelete, and vice versa', async () => {
    const current = await request(app).get('/api/permissions').set('Authorization', `Bearer ${adminToken}`);
    const oaRow = current.body.data.find((r) => r.role === 'Owner/Approver');
    const before = oaRow.modules.find((m) => m.module === 'customers');
    expect(before.singleDelete).toBe(false); // not in the original hardcoded set
    expect(before.bulkDelete).toBe(false);

    const updatedModules = oaRow.modules.map((m) => (m.module === 'customers' ? { ...m, bulkDelete: true } : m));
    await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'Owner/Approver', modules: updatedModules });

    const afterGet = await request(app).get('/api/permissions').set('Authorization', `Bearer ${adminToken}`);
    const afterRow = afterGet.body.data.find((r) => r.role === 'Owner/Approver').modules.find((m) => m.module === 'customers');
    expect(afterRow.bulkDelete).toBe(true);
    expect(afterRow.singleDelete).toBe(false); // unaffected by the bulkDelete grant

    // Owner/Approver still cannot archive (singleDelete) a customer despite now having bulkDelete.
    const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Bulk Vs Single Test', phone: '9000000009' });
    const archiveAttempt = await request(app).post(`/api/customers/${customer.body.data._id}/archive`).set('Authorization', `Bearer ${oaToken}`).send({ reason: 'test' });
    expect(archiveAttempt.status).toBe(403);
  });
});

// ---------------------------------------------------------------------
// Admin self-lockout and self-role-change protection
// ---------------------------------------------------------------------
describe('Admin self-protection', () => {
  test('permission-management routes are hardcoded Admin-only and never configurable - "users"/"permissions" are not valid module names', async () => {
    const res = await request(app)
      .put('/api/permissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'Admin', modules: [{ module: 'users', view: false }] });
    expect(res.status).toBe(400);
  });

  test('a non-Admin cannot reach the permission management API at all', async () => {
    const res = await request(app).get('/api/permissions').set('Authorization', `Bearer ${wmToken}`);
    expect(res.status).toBe(403);
  });

  test('an Admin cannot change their own role via PUT /api/users/:id', async () => {
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${adminToken}`);
    const res = await request(app).put(`/api/users/${me.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ role: 'Accounts' });
    expect(res.status).toBe(400);

    const confirm = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${adminToken}`);
    expect(confirm.body.data.role).toBe('Admin'); // unchanged
  });

  test('an Admin CAN still change another user\'s role - legitimate management is preserved', async () => {
    const target = await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Role Change Target', email: `rolechange${Date.now()}@rolepermission.com`, password: 'TargetPass123', role: 'Warehouse Staff' });
    const res = await request(app).put(`/api/users/${target.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ role: 'Warehouse Manager' });
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe('Warehouse Manager');
  });

  test('setting one\'s own role to the SAME value is allowed (not a real change)', async () => {
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${adminToken}`);
    const res = await request(app).put(`/api/users/${me.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ role: 'Admin', name: 'Admin' });
    expect(res.status).toBe(200);
  });
});

// ---------------------------------------------------------------------
// Audit logging
// ---------------------------------------------------------------------
describe('Permission change audit logging', () => {
  test('a successful permission update is recorded in AuditLog with a before/after snapshot', async () => {
    const current = await request(app).get('/api/permissions').set('Authorization', `Bearer ${adminToken}`);
    const accountsRow = current.body.data.find((r) => r.role === 'Accounts');
    const updatedModules = accountsRow.modules.map((m) => (m.module === 'expenses' ? { ...m, view: true } : m));
    const res = await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'Accounts', modules: updatedModules });
    expect(res.status).toBe(200);

    const AuditLog = require('../models/AuditLog');
    const log = await AuditLog.findOne({ entityType: 'RolePermission', action: 'UPDATE' }).sort({ createdAt: -1 });
    expect(log).toBeTruthy();
    expect(log.performedByRole).toBe('Admin');
    expect(log.fromValue).toBeTruthy();
    expect(log.toValue).toBeTruthy();
  });
});

// ---------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------
describe('Input validation', () => {
  test('an invalid role is rejected', async () => {
    const res = await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'NotARole', modules: [] });
    expect(res.status).toBe(400);
  });

  test('an invalid module name is rejected', async () => {
    const res = await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'Accounts', modules: [{ module: 'notAModule', view: true }] });
    expect(res.status).toBe(400);
  });

  test('a non-boolean action value is rejected', async () => {
    const res = await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'Accounts', modules: [{ module: 'expenses', view: 'yes' }] });
    expect(res.status).toBe(400);
  });

  test('modules must be an array', async () => {
    const res = await request(app).put('/api/permissions').set('Authorization', `Bearer ${adminToken}`).send({ role: 'Accounts', modules: 'not-an-array' });
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------
// Financial routes remain hardcoded, untouched by the matrix
// ---------------------------------------------------------------------
describe('Financial routes stay hardcoded', () => {
  test('Payment Void remains Admin-only regardless of the permission matrix (Accounts, who can create payments, still cannot void)', async () => {
    const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Financial Test Owner', phone: '9000000010' });
    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: `Financial Item ${Date.now()}`, category: 'Electronics', owner: customer.body.data._id, purchaseCost: 100 });
    await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
    const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Financial Buyer', phone: '9000000011' });
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${adminToken}`).send({ item: item.body.data._id, buyer: buyer.body.data._id, proposedPrice: 1000 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${adminToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${accountsToken}`).send({ invoice: invoice.body.data._id, direction: 'Receivable', amount: 1000, mode: 'Cash', date: new Date().toISOString() });
    expect(payment.status).toBe(201);
    const voidAttempt = await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${accountsToken}`).send({ reason: 'test' });
    expect(voidAttempt.status).toBe(403); // unaffected by D-2 - still hardcoded Admin-only
  });
});
