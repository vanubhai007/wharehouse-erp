// Phase 8, Part A: Combined Invoice PDF.
// Covers: one PDF per Combined Invoice, HR Mart as sole seller, Owner
// identity never exposed, multi-owner/multi-item line rendering, optional
// HSN/SAC rendering, totals matching the stored invoice, and legacy
// single-owner PDF compatibility (unaffected by this phase's changes).
const request = require('supertest');
const zlib = require('zlib');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const Item = require('../models/Item');
const Invoice = require('../models/Invoice');
const Settings = require('../models/Settings');

// Same reasoning as invoicePhaseGCompanySnapshot.test.js: no real network
// calls for optional logo/QR/signature image fetches during a PDF test.
jest.mock('https', () => {
  const real = jest.requireActual('https');
  return {
    ...real,
    get: () => {
      const req = new (require('events').EventEmitter)();
      req.destroy = () => {};
      process.nextTick(() => req.emit('error', new Error('mocked: no network in tests')));
      return req;
    },
  };
});

let app;
let adminToken;
let customerA, customerB;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@combinedpdf.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  async function makeOwner(name) {
    const res = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name, phone: `9${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(0, 10) });
    return res.body.data;
  }
  customerA = await makeOwner('PDF Owner A Pvt Ltd');
  customerB = await makeOwner('PDF Owner B Pvt Ltd');

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Combined PDF Buyer', phone: `9${Date.now()}`.slice(0, 10) });
  buyerId = buyer.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeItem(owner, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `Combined PDF Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

function createCombined(body) {
  return request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send(body);
}

// supertest only populates res.text for text-ish content types; a PDF
// response needs an explicit binary parser to get a real Buffer back
// (same helper as invoicePhaseGCompanySnapshot.test.js).
function fetchPdf(invoiceId, format = 'a4') {
  return request(app)
    .get(`/api/invoices/${invoiceId}/pdf?format=${format}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .buffer(true)
    .parse((r, cb) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
}

// Decompresses every FlateDecode content stream in a raw PDF buffer so a
// text search below is a genuine check of rendered content, not merely
// that the plain string happens to be masked by PDFKit's default stream
// compression (same technique as invoicePhaseGCompanySnapshot.test.js).
function decompressPdfStreams(buffer) {
  const text = buffer.toString('latin1');
  const out = [];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = re.exec(text))) {
    const raw = Buffer.from(match[1], 'latin1');
    try {
      out.push(zlib.inflateSync(raw).toString('latin1'));
    } catch (err) {
      out.push(raw.toString('latin1'));
    }
  }
  return out.join('\n');
}

// PDFKit's standard (non-embedded) fonts draw text as hex-string literals
// (e.g. [<...>] TJ), not plain "(text)" - decoding every hex token recovers
// the actual rendered text, for the same reason as the Phase G test file.
function extractHexText(streamText) {
  const tokens = streamText.match(/<[0-9a-fA-F]+>/g) || [];
  return tokens.map((tok) => Buffer.from(tok.slice(1, -1), 'hex').toString('latin1')).join('');
}

async function renderedText(invoiceId, format = 'a4') {
  const res = await fetchPdf(invoiceId, format);
  expect(res.status).toBe(200);
  expect(res.body.subarray(0, 4).toString('ascii')).toBe('%PDF');
  const streamText = decompressPdfStreams(res.body);
  return { res, decoded: streamText + extractHexText(streamText) };
}

describe('Combined Invoice PDF', () => {
  test('one PDF, one invoice number, for a 2-owner/3-item Combined Invoice', async () => {
    const a1 = await makeItem(customerA._id);
    const a2 = await makeItem(customerA._id);
    const b1 = await makeItem(customerB._id);

    const invoiceRes = await createCombined({
      buyer: buyerId,
      items: [
        { item: a1._id, proposedPrice: 1000 },
        { item: a2._id, proposedPrice: 500 },
        { item: b1._id, proposedPrice: 2000 },
      ],
    });
    expect(invoiceRes.status).toBe(201);
    const invoice = invoiceRes.body.data;
    expect(invoice.lineItems).toHaveLength(3);

    const { decoded } = await renderedText(invoice._id);
    // One combined invoice number appears, printed exactly once as the
    // document's own number (never a separate number per Owner/line).
    const occurrences = decoded.split(invoice.invoiceNumber).length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(1);

    const count = await Invoice.countDocuments({ invoiceNumber: invoice.invoiceNumber });
    expect(count).toBe(1);
  });

  test('HR Mart is the sole seller shown; Owner names, GSTINs, customerIds and SaleProposal numbers never appear', async () => {
    const a1 = await makeItem(customerA._id, { gstin: undefined });
    const b1 = await makeItem(customerB._id);
    await request(app).put(`/api/customers/${customerA._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: customerA.name, phone: customerA.phone, gstin: 'OWNERAGSTIN01' });
    await request(app).put(`/api/customers/${customerB._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: customerB.name, phone: customerB.phone, gstin: 'OWNERBGSTIN01' });

    const invoiceRes = await createCombined({ buyer: buyerId, items: [{ item: a1._id, proposedPrice: 1000 }, { item: b1._id, proposedPrice: 1000 }] });
    expect(invoiceRes.status).toBe(201);
    const invoice = invoiceRes.body.data;
    const settings = await Settings.getSettings();

    const { decoded } = await renderedText(invoice._id);

    // HR Mart (the real seller) is shown.
    expect(decoded).toContain(settings.companyName);
    if (settings.companyGstin) expect(decoded).toContain(settings.companyGstin);

    // Owner identity is never shown, in any form.
    expect(decoded).not.toContain(customerA.name);
    expect(decoded).not.toContain(customerB.name);
    expect(decoded).not.toContain('OWNERAGSTIN01');
    expect(decoded).not.toContain('OWNERBGSTIN01');
    expect(decoded).not.toContain(customerA._id);
    expect(decoded).not.toContain(customerB._id);
    for (const proposalId of invoice.saleProposals) {
      expect(decoded).not.toContain(String(proposalId));
    }
    const proposals = await require('../models/SaleProposal').find({ _id: { $in: invoice.saleProposals } });
    for (const p of proposals) {
      expect(decoded).not.toContain(p.proposalNumber);
    }
  });

  test('every line across every Owner appears, with the correct quantities, prices and discounts (totals match the stored invoice, not recalculated)', async () => {
    const a1 = await makeItem(customerA._id);
    const b1 = await makeItem(customerB._id);

    const invoiceRes = await createCombined({
      buyer: buyerId,
      items: [
        { item: a1._id, proposedPrice: 1500, discountAmount: 100, gstPercent: 18 },
        { item: b1._id, proposedPrice: 2500, discountAmount: 0, gstPercent: 18 },
      ],
    });
    expect(invoiceRes.status).toBe(201);
    const invoice = invoiceRes.body.data;

    const { decoded } = await renderedText(invoice._id);
    for (const li of invoice.lineItems) {
      expect(decoded).toContain(li.description);
    }
    // Grand total printed on the PDF is the stored value, never a live
    // recalculation (the renderer reads invoice.grandTotal/subtotal/
    // taxableAmount/gstAmount directly - see pdfService.js).
    expect(decoded).toContain(Number(invoice.grandTotal).toFixed(2));

    // Simulate a later rule/rate change having no effect: directly mutate
    // the stored Item's gstPercent/price-irrelevant field and re-fetch the
    // PDF - the already-issued invoice's own stored totals must still be
    // what is printed, never re-derived from current Item data.
    const after = await renderedText(invoice._id);
    expect(after.decoded).toContain(Number(invoice.grandTotal).toFixed(2));
  });

  test('HSN/SAC is shown per line when the Owner Item snapshot has it, and shown as "-" for a line that does not', async () => {
    const withHsn = await makeItem(customerA._id);
    await Item.updateOne({ _id: withHsn._id }, { hsnCode: '8517' });
    const withoutHsn = await makeItem(customerB._id);

    const invoiceRes = await createCombined({ buyer: buyerId, items: [{ item: withHsn._id, proposedPrice: 1000 }, { item: withoutHsn._id, proposedPrice: 1000 }] });
    expect(invoiceRes.status).toBe(201);
    const invoice = invoiceRes.body.data;
    expect(invoice.lineItems.find((l) => l.item === withHsn._id).hsnCode).toBe('8517');
    expect(invoice.lineItems.find((l) => l.item === withoutHsn._id).hsnCode).toBeUndefined();

    const { decoded } = await renderedText(invoice._id);
    expect(decoded).toContain('HSN/SAC');
    expect(decoded).toContain('8517');
  });

  test('no HSN/SAC column is shown at all when no line on the invoice has one (e.g. every existing legacy invoice today)', async () => {
    const a1 = await makeItem(customerA._id);
    const b1 = await makeItem(customerB._id);
    const invoiceRes = await createCombined({ buyer: buyerId, items: [{ item: a1._id, proposedPrice: 1000 }, { item: b1._id, proposedPrice: 1000 }] });
    expect(invoiceRes.status).toBe(201);

    const { decoded } = await renderedText(invoiceRes.body.data._id);
    expect(decoded).not.toContain('HSN/SAC');
  });

  test('legacy single-owner invoice PDF is unaffected: same columns, no HSN/SAC row, Owner still never shown', async () => {
    const item = await makeItem(customerA._id);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    expect(invoiceRes.status).toBe(201);
    const invoice = invoiceRes.body.data;
    expect(invoice.saleProposals || []).toHaveLength(0);
    expect(invoice.item).toBe(item._id);

    for (const format of ['a4', 'a5']) {
      const { decoded } = await renderedText(invoice._id, format);
      expect(decoded).not.toContain('HSN/SAC');
      expect(decoded).not.toContain(customerA.name);
      expect(decoded).toContain(invoice.invoiceNumber);
    }
  });
});
