// Owner Space Rent Management, Phase 1a: Owner Registration/Space Update
// history, the Final-Invoice-triggered Space Update Pending flag, Owner
// Rent Ledger accrual (reusing rentalService's own day-prorata math),
// Owner Rent Payments (void-able, never hard-deleted), and permission
// enforcement via the new 'ownerRent' module.
const request = require('supertest');
const Customer = require('../models/Customer');
const OwnerSpaceRecord = require('../models/OwnerSpaceRecord');
const OwnerRentPayment = require('../models/OwnerRentPayment');
const Payment = require('../models/Payment');
const Settlement = require('../models/Settlement');
const AuditLog = require('../models/AuditLog');
const { calculateRentalForPeriod } = require('../services/rentalService');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesMgrToken; // no ownerRent permission by default

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@ownerrent.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@ownerrent.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@ownerrent.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales Mgr', email: 'salesmgr@ownerrent.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesMgrToken = (await request(app).post('/api/auth/login').send({ email: 'salesmgr@ownerrent.com', password: 'SalesPass123' })).body.data.token;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function createOwner(overrides = {}) {
  const res = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({
    name: `Owner ${Date.now()}-${Math.random()}`, phone: `9${Date.now()}`.slice(0, 10), ...overrides,
  });
  return res.body.data._id;
}

function createSpace(ownerId, body, token = adminToken) {
  return request(app).post(`/api/owner-rent/${ownerId}/space`).set('Authorization', `Bearer ${token}`).send(body);
}

describe('Owner Registration + Space Update history', () => {
  test('the first space record is the manually entered TOTAL occupied space, flagged isInitial, with no previous values', async () => {
    const ownerId = await createOwner();
    const res = await createSpace(ownerId, { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-01-01', reason: 'Initial registration' });
    expect(res.status).toBe(201);
    expect(res.body.data.isInitial).toBe(true);
    expect(res.body.data.occupiedSpaceSqFt).toBe(500);
    expect(res.body.data.previousOccupiedSpaceSqFt).toBeUndefined();

    const history = await request(app).get(`/api/owner-rent/${ownerId}/space`).set('Authorization', `Bearer ${adminToken}`);
    expect(history.body.data.current.occupiedSpaceSqFt).toBe(500);
    expect(history.body.data.history.length).toBe(1);
  });

  test('a Space Update preserves the previous value, records old/new/effectiveDate/reason/user, and never overwrites history', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-01-01', reason: 'Initial registration' });
    const update = await createSpace(ownerId, { occupiedSpaceSqFt: 300, ratePerSqFtPerMonth: 12, effectiveDate: '2026-02-01', reason: 'Owner sold goods, space reduced' });
    expect(update.status).toBe(201);
    expect(update.body.data.isInitial).toBe(false);
    expect(update.body.data.previousOccupiedSpaceSqFt).toBe(500);
    expect(update.body.data.previousRatePerSqFtPerMonth).toBe(10);
    expect(update.body.data.createdBy).toBeTruthy();

    const history = await request(app).get(`/api/owner-rent/${ownerId}/space`).set('Authorization', `Bearer ${adminToken}`);
    expect(history.body.data.history.length).toBe(2); // both records preserved
    expect(history.body.data.current.occupiedSpaceSqFt).toBe(300); // current = latest by effectiveDate
    const original = await OwnerSpaceRecord.findOne({ owner: ownerId, isInitial: true });
    expect(original.occupiedSpaceSqFt).toBe(500); // untouched, never overwritten
  });

  test('a reason is mandatory for every space record', async () => {
    const ownerId = await createOwner();
    const res = await createSpace(ownerId, { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-01-01' });
    expect(res.status).toBe(400);
  });

  test('an effective date earlier than the most recent record is rejected (409) - history stays in order', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-03-01', reason: 'Initial' });
    const res = await createSpace(ownerId, { occupiedSpaceSqFt: 300, ratePerSqFtPerMonth: 10, effectiveDate: '2026-02-01', reason: 'Backdated attempt' });
    expect(res.status).toBe(409);
  });

  test('an unknown owner returns 404', async () => {
    const res = await createSpace('000000000000000000000000', { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-01-01', reason: 'x' });
    expect(res.status).toBe(404);
  });
});

describe('Final Invoice triggers a Space Update Pending flag (never auto-zeroes or estimates space)', () => {
  async function makeAvailableItem(ownerId) {
    const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name: `Rent Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: ownerId, purchaseCost: 500,
    });
    return res.body.data._id;
  }

  test('createDirectInvoice (one of the two verified Final Invoice paths) sets spaceUpdatePending with a reason, without touching occupiedSpaceSqFt', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-01-01', reason: 'Initial' });
    const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Rent Buyer', phone: `9${Date.now()}`.slice(0, 10) });
    const itemId = await makeAvailableItem(ownerId);

    const invoice = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyer.body.data._id, proposedPrice: 1000 });
    expect(invoice.status).toBe(201);

    const owner = await Customer.findById(ownerId);
    expect(owner.spaceUpdatePending).toBe(true);
    expect(owner.spaceUpdatePendingSince).toBeTruthy();
    expect(owner.spaceUpdatePendingReason).toMatch(/Final invoice/);

    // Never auto-zeroed or estimated - the space value itself is untouched.
    const current = await OwnerSpaceRecord.findOne({ owner: ownerId }).sort({ effectiveDate: -1 });
    expect(current.occupiedSpaceSqFt).toBe(500);

    const pendingList = await request(app).get('/api/owner-rent/pending').set('Authorization', `Bearer ${adminToken}`);
    expect(pendingList.body.data.some((o) => String(o._id) === String(ownerId))).toBe(true);
  });

  test('confirming a new Space Update clears the pending flag', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-01-01', reason: 'Initial' });
    const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Rent Buyer2', phone: `9${Date.now()}`.slice(0, 10) });
    const itemId = await makeAvailableItem(ownerId);
    await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: itemId, buyer: buyer.body.data._id, proposedPrice: 1000 });
    expect((await Customer.findById(ownerId)).spaceUpdatePending).toBe(true);

    await createSpace(ownerId, { occupiedSpaceSqFt: 400, ratePerSqFtPerMonth: 10, effectiveDate: '2026-02-01', reason: 'Confirmed new space after sale' });

    const owner = await Customer.findById(ownerId);
    expect(owner.spaceUpdatePending).toBe(false);
    expect(owner.spaceUpdatePendingSince).toBeFalsy();
  });
});

describe('Owner Rent Ledger accrual (reuses rentalService day-prorata math, never Item-level)', () => {
  test('accrual within a single space record matches calculateRentalForPeriod exactly', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 1000, ratePerSqFtPerMonth: 5, effectiveDate: '2026-01-01', reason: 'Initial' });

    const res = await request(app).get(`/api/owner-rent/${ownerId}/ledger?from=2026-01-01&to=2026-01-16`).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);

    const expected = calculateRentalForPeriod(1000, 5, '2026-01-01', '2026-01-16', 0, '2026-01-16');
    expect(res.body.data.accrued).toBe(expected.amount);
  });

  test('accrual spanning a Space Update correctly splits across both the old and new space/rate', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 1000, ratePerSqFtPerMonth: 5, effectiveDate: '2026-01-01', reason: 'Initial' });
    await createSpace(ownerId, { occupiedSpaceSqFt: 600, ratePerSqFtPerMonth: 8, effectiveDate: '2026-01-11', reason: 'Reduced after sale' });

    const res = await request(app).get(`/api/owner-rent/${ownerId}/ledger?from=2026-01-01&to=2026-01-21`).set('Authorization', `Bearer ${adminToken}`);
    const firstHalf = calculateRentalForPeriod(1000, 5, '2026-01-01', '2026-01-11', 0, '2026-01-11');
    const secondHalf = calculateRentalForPeriod(600, 8, '2026-01-11', '2026-01-21', 0, '2026-01-21');
    const expectedTotal = Math.round((firstHalf.amount + secondHalf.amount) * 100) / 100;
    expect(res.body.data.accrued).toBe(expectedTotal);
  });

  test('a date range before the owner even had a space record accrues zero', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 1000, ratePerSqFtPerMonth: 5, effectiveDate: '2026-06-01', reason: 'Initial' });
    const res = await request(app).get(`/api/owner-rent/${ownerId}/ledger?from=2026-01-01&to=2026-02-01`).set('Authorization', `Bearer ${adminToken}`);
    expect(res.body.data.accrued).toBe(0);
  });
});

describe('Owner Rent Payments (separate from Buyer Payments and Owner Settlements) + ledger received/pending/opening/closing balance', () => {
  test('recording a Rent Received payment is reflected in the ledger, and never touches Payment or Settlement', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 1000, ratePerSqFtPerMonth: 30, effectiveDate: '2026-01-01', reason: 'Initial' }); // Rs. 30000/month flat-ish

    const payment = await request(app).post(`/api/owner-rent/${ownerId}/payments`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 5000, mode: 'UPI', date: '2026-01-15' });
    expect(payment.status).toBe(201);

    const paymentCountBefore = await Payment.countDocuments({});
    const settlementCountBefore = await Settlement.countDocuments({});
    expect(paymentCountBefore).toBe(0); // unaffected
    expect(settlementCountBefore).toBe(0); // unaffected

    const ledger = await request(app).get(`/api/owner-rent/${ownerId}/ledger?from=2026-01-01&to=2026-02-01`).set('Authorization', `Bearer ${adminToken}`);
    expect(ledger.body.data.received).toBe(5000);
    expect(ledger.body.data.pending).toBe(Math.round((ledger.body.data.accrued - 5000) * 100) / 100);
  });

  test('opening balance carries forward unpaid accrual from before the requested range; closing balance reflects the range', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 1000, ratePerSqFtPerMonth: 30, effectiveDate: '2026-01-01', reason: 'Initial' });
    await request(app).post(`/api/owner-rent/${ownerId}/payments`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 1000, mode: 'Cash', date: '2026-01-10' });

    const janAccrual = calculateRentalForPeriod(1000, 30, '2026-01-01', '2026-02-01', 0, '2026-02-01').amount;
    const expectedOpeningForFeb = Math.round((janAccrual - 1000) * 100) / 100;

    const feb = await request(app).get(`/api/owner-rent/${ownerId}/ledger?from=2026-02-01&to=2026-03-01`).set('Authorization', `Bearer ${adminToken}`);
    expect(feb.body.data.openingBalance).toBe(expectedOpeningForFeb);

    const febAccrual = calculateRentalForPeriod(1000, 30, '2026-02-01', '2026-03-01', 0, '2026-03-01').amount;
    expect(feb.body.data.closingBalance).toBe(Math.round((expectedOpeningForFeb + febAccrual) * 100) / 100);
  });

  test('a voided payment no longer counts toward received, but the record itself is preserved (never hard-deleted)', async () => {
    const ownerId = await createOwner();
    await createSpace(ownerId, { occupiedSpaceSqFt: 1000, ratePerSqFtPerMonth: 30, effectiveDate: '2026-01-01', reason: 'Initial' });
    const payment = await request(app).post(`/api/owner-rent/${ownerId}/payments`).set('Authorization', `Bearer ${adminToken}`).send({ amount: 2000, date: '2026-01-15' });

    const voided = await request(app).post(`/api/owner-rent/${ownerId}/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'entered twice by mistake' });
    expect(voided.status).toBe(200);

    const stillExists = await OwnerRentPayment.findById(payment.body.data._id);
    expect(stillExists).toBeTruthy(); // preserved
    expect(stillExists.status).toBe('Void');

    const ledger = await request(app).get(`/api/owner-rent/${ownerId}/ledger?from=2026-01-01&to=2026-02-01`).set('Authorization', `Bearer ${adminToken}`);
    expect(ledger.body.data.received).toBe(0);

    const audit = await AuditLog.findOne({ entityType: 'OwnerRentPayment', entityId: payment.body.data._id, action: 'VOID' });
    expect(audit).toBeTruthy();
  });

  test('voiding requires a reason, and an already-void payment cannot be voided again', async () => {
    const ownerId = await createOwner();
    const payment = await request(app).post(`/api/owner-rent/${ownerId}/payments`).set('Authorization', `Bearer ${adminToken}`).send({ amount: 500, date: '2026-01-01' });

    const noReason = await request(app).post(`/api/owner-rent/${ownerId}/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(noReason.status).toBe(400);

    await request(app).post(`/api/owner-rent/${ownerId}/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'first void' });
    const secondVoid = await request(app).post(`/api/owner-rent/${ownerId}/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'second void' });
    expect(secondVoid.status).toBe(409);
  });

  test('amount must be a positive number', async () => {
    const ownerId = await createOwner();
    const res = await request(app).post(`/api/owner-rent/${ownerId}/payments`).set('Authorization', `Bearer ${adminToken}`).send({ amount: -100 });
    expect(res.status).toBe(400);
  });
});

describe('Permission enforcement (ownerRent module)', () => {
  test('a role without ownerRent create/delete permission cannot create a space record or record a payment, but CAN still view (OPEN_VIEW, same convention as expenses/customers)', async () => {
    const ownerId = await createOwner();
    const space = await createSpace(ownerId, { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-01-01', reason: 'x' }, salesMgrToken);
    expect(space.status).toBe(403);

    const payment = await request(app).post(`/api/owner-rent/${ownerId}/payments`).set('Authorization', `Bearer ${salesMgrToken}`).send({ amount: 500 });
    expect(payment.status).toBe(403);

    const ledger = await request(app).get(`/api/owner-rent/${ownerId}/ledger`).set('Authorization', `Bearer ${salesMgrToken}`);
    expect(ledger.status).toBe(200);
  });

  test('Accounts (granted ownerRent by default) can create a space record and record a payment', async () => {
    const ownerId = await createOwner();
    const space = await createSpace(ownerId, { occupiedSpaceSqFt: 500, ratePerSqFtPerMonth: 10, effectiveDate: '2026-01-01', reason: 'x' }, accountsToken);
    expect(space.status).toBe(201);
    const payment = await request(app).post(`/api/owner-rent/${ownerId}/payments`).set('Authorization', `Bearer ${accountsToken}`).send({ amount: 500 });
    expect(payment.status).toBe(201);
  });
});
