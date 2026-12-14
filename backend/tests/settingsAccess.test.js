const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');

let app;
let adminToken;
const tokens = {};

const COMPANY_FIELDS = [
  'companyName',
  'companyAddress',
  'companyGstin',
  'companyPhone',
  'companyEmail',
  'companyLogoUrl',
  // Phase G: Invoice Branding - same 'company' category, Admin-only.
  'companyPan',
  'bankDetails',
  'upiQrUrl',
  'authorizedSignatureUrl',
  'invoiceTermsAndConditions',
  'invoiceFooterText',
];
const RENTAL_FIELDS = ['defaultRatePerSqFtPerMonth', 'rentalDaysPerMonth'];
const TAX_FIELDS = ['defaultGstPercent', 'defaultCommissionPercent', 'defaultCommissionType'];
const NUMBERING_FIELDS = ['invoicePrefix', 'quotationPrefix', 'dispatchNotePrefix'];
const ALL_SETTINGS_FIELDS = [...COMPANY_FIELDS, ...RENTAL_FIELDS, ...TAX_FIELDS, ...NUMBERING_FIELDS];

async function createRoleUser(role, email, password) {
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: role, email, password, role });
  const login = await request(app).post('/api/auth/login').send({ email, password });
  return login.body.data.token;
}

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Admin', email: 'admin@settingsaccess.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  tokens['Warehouse Manager'] = await createRoleUser('Warehouse Manager', 'manager@settingsaccess.com', 'ManagerPass123');
  tokens['Warehouse Staff'] = await createRoleUser('Warehouse Staff', 'staff@settingsaccess.com', 'StaffPass123');
  tokens['Accounts'] = await createRoleUser('Accounts', 'accounts@settingsaccess.com', 'AccountsPass123');
  tokens['Sales/Buyer Manager'] = await createRoleUser('Sales/Buyer Manager', 'sales@settingsaccess.com', 'SalesPass123');
  tokens['Owner/Approver'] = await createRoleUser('Owner/Approver', 'approver@settingsaccess.com', 'ApproverPass123');
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function expectFieldsPresent(data, fields) {
  for (const f of fields) expect(data).toHaveProperty(f);
}
function expectFieldsAbsent(data, fields) {
  for (const f of fields) expect(data).not.toHaveProperty(f);
}

test('Admin reads every settings field', async () => {
  const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(200);
  expectFieldsPresent(res.body.data, ALL_SETTINGS_FIELDS);
});

test('Warehouse Manager reads only Rental and Numbering, never Company or Tax', async () => {
  const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${tokens['Warehouse Manager']}`);
  expect(res.status).toBe(200);
  expectFieldsPresent(res.body.data, [...RENTAL_FIELDS, ...NUMBERING_FIELDS]);
  expectFieldsAbsent(res.body.data, [...COMPANY_FIELDS, ...TAX_FIELDS]);
});

test('Accounts reads Rental, Tax and Numbering, never Company', async () => {
  const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${tokens['Accounts']}`);
  expect(res.status).toBe(200);
  expectFieldsPresent(res.body.data, [...RENTAL_FIELDS, ...TAX_FIELDS, ...NUMBERING_FIELDS]);
  expectFieldsAbsent(res.body.data, COMPANY_FIELDS);
});

test('Sales/Buyer Manager reads only Tax and Numbering, never Company or Rental', async () => {
  const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${tokens['Sales/Buyer Manager']}`);
  expect(res.status).toBe(200);
  expectFieldsPresent(res.body.data, [...TAX_FIELDS, ...NUMBERING_FIELDS]);
  expectFieldsAbsent(res.body.data, [...COMPANY_FIELDS, ...RENTAL_FIELDS]);
});

test('Owner/Approver reads only Rental and Tax, never Company or Numbering', async () => {
  const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${tokens['Owner/Approver']}`);
  expect(res.status).toBe(200);
  expectFieldsPresent(res.body.data, [...RENTAL_FIELDS, ...TAX_FIELDS]);
  expectFieldsAbsent(res.body.data, [...COMPANY_FIELDS, ...NUMBERING_FIELDS]);
});

test('Warehouse Staff reads no settings fields at all', async () => {
  const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${tokens['Warehouse Staff']}`);
  expect(res.status).toBe(200);
  expectFieldsAbsent(res.body.data, ALL_SETTINGS_FIELDS);
  expect(Object.keys(res.body.data)).toHaveLength(0);
});

test('PUT /api/settings is Admin-only: every non-Admin role is rejected', async () => {
  for (const role of Object.keys(tokens)) {
    const res = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${tokens[role]}`)
      .send({ companyName: 'Attempted Change' });
    expect(res.status).toBe(403);
  }
});

test('PUT /api/settings succeeds for Admin', async () => {
  const res = await request(app)
    .put('/api/settings')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ companyName: 'Updated By Admin' });
  expect(res.status).toBe(200);
  expect(res.body.data.companyName).toBe('Updated By Admin');
});
