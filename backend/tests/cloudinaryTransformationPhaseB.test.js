const request = require('supertest');
const { startTestDb, stopTestDb } = require('./testUtils');
const { ROLES } = require('../config/constants');
const Item = require('../models/Item');
const Customer = require('../models/Customer');

// Cloudinary replaced by an in-memory fake, same pattern as
// uploadSecurity.test.js - no network calls, no credentials. Captures the
// exact options object (including transformation) passed to upload_stream
// for every file, so the folder-scoping rule can be asserted precisely.
const mockUploads = [];
jest.mock('../config/cloudinary', () => {
  const { Writable } = require('stream');
  let counter = 0;
  return {
    isConfigured: true,
    cloudinary: {
      uploader: {
        upload_stream: (options, callback) => {
          const chunks = [];
          return new Writable({
            write(chunk, encoding, next) {
              chunks.push(chunk);
              next();
            },
            final(next) {
              counter += 1;
              const publicId = `${options.folder}/mock${counter}`;
              mockUploads.push({ publicId, folder: options.folder, resourceType: options.resource_type, transformation: options.transformation });
              next();
              callback(null, { secure_url: `https://res.cloudinary.com/mock/${options.resource_type}/upload/${publicId}`, public_id: publicId, bytes: Buffer.concat(chunks).length });
            },
          });
        },
        destroy: () => Promise.resolve({ result: 'ok' }),
      },
    },
  };
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

let app;
let adminToken;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');
  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phaseb-transform.com', password: 'AdminPass123', role: ROLES.ADMIN });
  adminToken = admin.body.data.token;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

beforeEach(() => {
  mockUploads.length = 0;
});

const EXPECTED_TRANSFORMATION = [{ width: 1600, height: 1600, crop: 'limit', quality: 'auto', fetch_format: 'auto' }];

function uploadTo(folderName, bytes, filename, contentType) {
  return request(app)
    .post(`/api/uploads/${folderName}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('files', bytes, { filename, contentType });
}

test('an image uploaded to the items folder gets the 1600x1600 resize + auto quality/format transformation', async () => {
  const res = await uploadTo('items', PNG, 'photo.png', 'image/png');
  expect(res.status).toBe(201);
  expect(mockUploads).toHaveLength(1);
  expect(mockUploads[0].transformation).toEqual(EXPECTED_TRANSFORMATION);
});

test('a PDF uploaded to the items folder (raw resource type) gets no transformation', async () => {
  const res = await uploadTo('items', PDF, 'bill.pdf', 'application/pdf');
  expect(res.status).toBe(201);
  expect(mockUploads).toHaveLength(1);
  expect(mockUploads[0].resourceType).toBe('raw');
  expect(mockUploads[0].transformation).toBeUndefined();
});

test.each(['expenses', 'customers', 'payments', 'refurbishment'])(
  'an image uploaded to the %s folder gets no transformation (items-only scoping)',
  async (folderName) => {
    const res = await uploadTo(folderName, PNG, 'photo.png', 'image/png');
    expect(res.status).toBe(201);
    expect(mockUploads).toHaveLength(1);
    expect(mockUploads[0].transformation).toBeUndefined();
  }
);

test('multiple files in one request to items each get the transformation applied only where appropriate', async () => {
  const res = await request(app)
    .post('/api/uploads/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('files', PNG, { filename: 'a.png', contentType: 'image/png' })
    .attach('files', PDF, { filename: 'b.pdf', contentType: 'application/pdf' });
  expect(res.status).toBe(201);
  expect(mockUploads).toHaveLength(2);
  const imageUpload = mockUploads.find((u) => u.resourceType === 'image');
  const rawUpload = mockUploads.find((u) => u.resourceType === 'raw');
  expect(imageUpload.transformation).toEqual(EXPECTED_TRANSFORMATION);
  expect(rawUpload.transformation).toBeUndefined();
});

// Requirement 6: mainPhoto must be an image, never a document/PDF -
// enforced at the model level, independent of the upload endpoint.
describe('mainPhoto image-type enforcement', () => {
  let owner;
  let counter = 0;
  beforeAll(async () => {
    owner = await Customer.create({ customerId: 'CUST-PHASEB-1', name: 'Phase B Owner', phone: '9960000001', customerType: 'Individual Owner' });
  });

  function makeItem(overrides = {}) {
    counter += 1;
    return Item.create({
      itemId: `ITM-PHASEB-${Date.now()}-${counter}`,
      name: 'Phase B Item',
      category: 'Electronics',
      owner: owner._id,
      purchaseCost: 500,
      ...overrides,
    });
  }

  test('an image delivery URL is accepted as mainPhoto', async () => {
    const item = await makeItem({
      mainPhoto: { url: 'https://res.cloudinary.com/demo/image/upload/hrwarehouse/items/photo1', publicId: 'hrwarehouse/items/photo1' },
    });
    expect(item.mainPhoto.url).toContain('/image/upload/');
  });

  test('a raw (PDF) delivery URL is rejected as mainPhoto', async () => {
    await expect(
      makeItem({
        mainPhoto: { url: 'https://res.cloudinary.com/demo/raw/upload/hrwarehouse/items/bill.pdf', publicId: 'hrwarehouse/items/bill.pdf' },
      })
    ).rejects.toThrow(/mainPhoto must be an image file/);
  });

  test('an existing item cannot have its mainPhoto replaced with a PDF via a later save', async () => {
    const item = await makeItem({
      mainPhoto: { url: 'https://res.cloudinary.com/demo/image/upload/hrwarehouse/items/photo2', publicId: 'hrwarehouse/items/photo2' },
    });
    item.mainPhoto = { url: 'https://res.cloudinary.com/demo/raw/upload/hrwarehouse/items/swap.pdf', publicId: 'hrwarehouse/items/swap.pdf' };
    await expect(item.save()).rejects.toThrow(/mainPhoto must be an image file/);
  });
});
