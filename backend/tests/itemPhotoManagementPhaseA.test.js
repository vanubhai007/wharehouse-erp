const { startTestDb, stopTestDb } = require('./testUtils');
const Item = require('../models/Item');
const Customer = require('../models/Customer');

let owner;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  owner = await Customer.create({ customerId: 'CUST-PHOTO-A-1', name: 'Photo Phase A Owner', phone: '9950000001', customerType: 'Individual Owner' });
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

function photoRef(n) {
  return { url: `https://res.cloudinary.com/demo/image/upload/hrwarehouse/items/photo-${n}`, publicId: `hrwarehouse/items/photo-${n}` };
}

async function makeItem(overrides = {}) {
  const suffix = uniqueSuffix();
  return Item.create({
    itemId: `ITM-PHOTO-A-${suffix}`,
    name: 'Phase A Photo Item',
    category: 'Electronics',
    owner: owner._id,
    purchaseCost: 500,
    ...overrides,
  });
}

// Backward compatibility.
test('an item created with no mainPhoto and no photos continues to work exactly as before', async () => {
  const item = await makeItem();
  expect(item.mainPhoto).toBeUndefined();
  expect(item.photos).toEqual([]);

  const refetched = await Item.findById(item._id);
  expect(refetched.mainPhoto).toBeFalsy();
  expect(refetched.photos.length).toBe(0);
  // Unrelated fields and the normal save/status-history path are unaffected.
  expect(refetched.name).toBe('Phase A Photo Item');
});

test('an existing item document with legacy `photos` entries (no mainPhoto field at all) still saves cleanly', async () => {
  const item = await makeItem({ photos: [photoRef(1), photoRef(2)] });
  expect(item.mainPhoto).toBeUndefined();
  expect(item.photos.length).toBe(2);

  // Simulate an unrelated update on a "legacy" item that never had mainPhoto set.
  item.name = 'Renamed Legacy Item';
  await item.save();
  const refetched = await Item.findById(item._id);
  expect(refetched.name).toBe('Renamed Legacy Item');
  expect(refetched.mainPhoto).toBeFalsy();
  expect(refetched.photos.length).toBe(2);
});

// mainPhoto as a single embedded sub-document.
test('mainPhoto can be set to a single file reference and round-trips correctly', async () => {
  const item = await makeItem();
  item.mainPhoto = photoRef('main');
  await item.save();

  const refetched = await Item.findById(item._id);
  expect(refetched.mainPhoto.url).toBe(photoRef('main').url);
  expect(refetched.mainPhoto.publicId).toBe(photoRef('main').publicId);
  // It is a single object, never an array.
  expect(Array.isArray(refetched.mainPhoto)).toBe(false);
});

test('mainPhoto requires url and publicId when set (same fileSchema rules as photos/documents)', async () => {
  const item = await makeItem();
  item.mainPhoto = { originalName: 'missing-required-fields.jpg' };
  await expect(item.save()).rejects.toThrow();
});

test('mainPhoto can be replaced and removed (set to undefined)', async () => {
  const item = await makeItem({ mainPhoto: photoRef('old') });
  item.mainPhoto = photoRef('new');
  await item.save();
  expect((await Item.findById(item._id)).mainPhoto.publicId).toBe(photoRef('new').publicId);

  item.mainPhoto = undefined;
  await item.save();
  expect((await Item.findById(item._id)).mainPhoto).toBeFalsy();
});

// The 10-photo limit.
test('exactly 10 additional photos is accepted', async () => {
  const tenPhotos = Array.from({ length: 10 }, (_, i) => photoRef(i));
  const item = await makeItem({ photos: tenPhotos });
  expect(item.photos.length).toBe(10);
});

test('an 11th additional photo is rejected with a clean validation error', async () => {
  const elevenPhotos = Array.from({ length: 11 }, (_, i) => photoRef(i));
  await expect(makeItem({ photos: elevenPhotos })).rejects.toThrow(/at most 10 additional photos/);
});

test('an existing item with 10 photos cannot have an 11th added via a later save', async () => {
  const tenPhotos = Array.from({ length: 10 }, (_, i) => photoRef(i));
  const item = await makeItem({ photos: tenPhotos });

  item.photos.push(photoRef('eleventh'));
  await expect(item.save()).rejects.toThrow(/at most 10 additional photos/);

  const refetched = await Item.findById(item._id);
  expect(refetched.photos.length).toBe(10); // the rejected save never persisted
});

// Independence of mainPhoto and the 10-photo cap.
test('mainPhoto does not count toward the 10 additional-photos limit', async () => {
  const tenPhotos = Array.from({ length: 10 }, (_, i) => photoRef(i));
  const item = await makeItem({ mainPhoto: photoRef('main'), photos: tenPhotos });
  expect(item.mainPhoto.publicId).toBe(photoRef('main').publicId);
  expect(item.photos.length).toBe(10);
});
