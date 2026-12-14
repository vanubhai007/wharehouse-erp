const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const { calculateItemRental } = require('../services/rentalService');

let app;
let adminToken;
let customerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Admin', email: 'admin@rentalrate.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  const customer = await request(app)
    .post('/api/customers')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Rate Test Owner', phone: '9222222222' });
  customerId = customer.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function createLocation(overrides = {}) {
  const res = await request(app)
    .post('/api/warehouse/locations')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ code: `RATE-${Date.now()}-${Math.random()}`, zone: 'Z1', areaSqFt: 100, ...overrides });
  expect(res.status).toBe(201);
  return res.body.data;
}

test('creating an item at a location with a custom rate snapshots that rate onto locationHistory', async () => {
  const location = await createLocation({ ratePerSqFtPerMonth: 25 });

  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: 'Item With Custom Rate',
      category: 'Electronics',
      owner: customerId,
      purchaseCost: 1000,
      currentLocation: location._id,
      storageAreaSqFt: 10,
    });

  expect(itemRes.status).toBe(201);
  expect(itemRes.body.data.locationHistory).toHaveLength(1);
  expect(itemRes.body.data.locationHistory[0].ratePerSqFtPerMonth).toBe(25);
});

test('creating an item at a location with no rate set falls back to the Settings default', async () => {
  const location = await createLocation(); // no ratePerSqFtPerMonth

  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: 'Item With Default Rate',
      category: 'Electronics',
      owner: customerId,
      purchaseCost: 1000,
      currentLocation: location._id,
      storageAreaSqFt: 10,
    });

  expect(itemRes.status).toBe(201);
  expect(itemRes.body.data.locationHistory).toHaveLength(1);
  expect(itemRes.body.data.locationHistory[0].ratePerSqFtPerMonth).toBe(10); // DEFAULT_SETTINGS.defaultRatePerSqFtPerMonth
});

test('moving an item to a new location snapshots the new rate and leaves the closed-out entry untouched', async () => {
  const locationA = await createLocation({ ratePerSqFtPerMonth: 15 });
  const locationB = await createLocation({ ratePerSqFtPerMonth: 40 });

  const itemRes = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: 'Item That Moves',
      category: 'Electronics',
      owner: customerId,
      purchaseCost: 1000,
      currentLocation: locationA._id,
      storageAreaSqFt: 5,
    });
  const itemId = itemRes.body.data._id;

  const moveRes = await request(app)
    .post(`/api/items/${itemId}/move-location`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ locationId: locationB._id, areaSqFt: 8 });

  expect(moveRes.status).toBe(200);
  const history = moveRes.body.data.locationHistory;
  expect(history).toHaveLength(2);

  const closedEntry = history.find((h) => String(h.location) === String(locationA._id));
  const openEntry = history.find((h) => String(h.location) === String(locationB._id));

  expect(closedEntry.ratePerSqFtPerMonth).toBe(15); // unchanged by the move
  expect(closedEntry.endDate).toBeTruthy(); // closed out
  expect(openEntry.ratePerSqFtPerMonth).toBe(40); // newly snapshotted
  expect(openEntry.endDate).toBeFalsy(); // currently occupying
});

test('regression: a pre-existing locationHistory entry with no snapshotted rate still falls back to the Settings default, unchanged by this fix', () => {
  const settings = { defaultRatePerSqFtPerMonth: 10, rentalDaysPerMonth: 0 };
  const item = {
    locationHistory: [
      {
        // Old-style entry: no ratePerSqFtPerMonth field at all (as every entry created before this fix).
        location: 'legacy-location',
        areaSqFt: 100,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-11'), // 10 days occupied
      },
      {
        // New-style entry: carries its own snapshotted rate.
        location: 'new-location',
        areaSqFt: 100,
        ratePerSqFtPerMonth: 50,
        startDate: new Date('2026-01-11'),
        endDate: new Date('2026-01-21'), // 10 days occupied
      },
    ],
  };

  const result = calculateItemRental(item, settings, new Date('2026-02-01'));

  // Legacy entry: 100 sqft * default rate 10 / 31 days in Jan * 10 days occupied.
  const legacyExpected = Math.round(((100 * 10) / 31) * 10 * 100) / 100;
  // New entry: 100 sqft * snapshotted rate 50 / 31 days in Jan * 10 days occupied.
  const newExpected = Math.round(((100 * 50) / 31) * 10 * 100) / 100;

  expect(result.details[0].amount).toBeCloseTo(legacyExpected, 2);
  expect(result.details[1].amount).toBeCloseTo(newExpected, 2);
});
