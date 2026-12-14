const request = require('supertest');
const zlib = require('zlib');
// Phase INV-C: SaleProposal creation/submission/cancellation now uses a
// transaction (stock allocation), so this needs the replica-set-backed
// harness, not plain testUtils.js.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');
const { ROLES } = require('../config/constants');
const Item = require('../models/Item');
const Invoice = require('../models/Invoice');

// pdfService fetches each snapshot image (logo/QR/signature) over real
// https to embed it in the PDF. The URLs used in this file are
// well-formed but point at no real Cloudinary account, so without this
// mock every PDF-generation test would make a real, environment-dependent
// network call for no benefit - fetchInvoiceImage already treats any
// failure as "skip this image" (never throws), so mocking a fast,
// deterministic failure here exercises that exact fallback path reliably.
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

// Only the cloud name is needed for link validation; no real credentials
// are set (same pattern as refurbishmentPhotos.test.js/fileRefs.test.js).
const CLOUD = 'phasegcloud';
const originalCloudName = process.env.CLOUDINARY_CLOUD_NAME;
process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
const approvedImageUrl = (name) => `https://res.cloudinary.com/${CLOUD}/image/upload/v1700000000/hrwarehouse/settings/${name}.png`;

// Fakes Cloudinary for the /api/uploads/settings route only (scenario 4) -
// no network calls, no credentials, same pattern as uploadSecurity.test.js.
const mockDestroys = [];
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
            write(chunk, encoding, next) { chunks.push(chunk); next(); },
            final(next) {
              counter += 1;
              const publicId = `${options.folder}/mock${counter}`;
              next();
              callback(null, { secure_url: `https://res.cloudinary.com/${CLOUD}/image/upload/${publicId}`, public_id: publicId, bytes: Buffer.concat(chunks).length });
            },
          });
        },
        // Used by services/qrService.js (every Item creation generates a QR
        // code) - every real request flow in this file creates at least one
        // Item, so this must exist even though this file isn't testing QR
        // generation itself.
        upload: async (data, options) => {
          counter += 1;
          const publicId = `${options.folder}/${options.public_id || `mock${counter}`}`;
          return { secure_url: `https://res.cloudinary.com/${CLOUD}/image/upload/${publicId}`, public_id: publicId };
        },
        destroy: (publicId, opts, cb) => {
          mockDestroys.push(publicId);
          if (cb) cb(null, { result: 'ok' });
          return Promise.resolve({ result: 'ok' });
        },
      },
    },
  };
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

let app;
let adminToken;
let salesToken;
let approverToken;
let counter = 0;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phaseg.com', password: 'AdminPass123', role: ROLES.ADMIN });
  adminToken = admin.body.data.token;
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@phaseg.com', password: 'SalesPass123', role: ROLES.SALES_MANAGER });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@phaseg.com', password: 'SalesPass123' })).body.data.token;
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Approver', email: 'approver@phaseg.com', password: 'ApproverPass123', role: ROLES.OWNER_APPROVER });
  approverToken = (await request(app).post('/api/auth/login').send({ email: 'approver@phaseg.com', password: 'ApproverPass123' })).body.data.token;
}, 60000);

afterAll(async () => {
  await stopTestDb();
  if (originalCloudName === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
  else process.env.CLOUDINARY_CLOUD_NAME = originalCloudName;
});

function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

async function fullSaleToInvoice(overrides = {}) {
  const suffix = uniqueSuffix();
  const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase G Customer', phone: `97${suffix}`.slice(0, 10) });
  const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Phase G Item', category: 'Electronics', owner: customer.body.data._id, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Phase G Buyer', phone: `98${suffix}`.slice(0, 10) });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyer.body.data._id, proposedPrice: 4000, ...overrides });
  const submitted = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submitted.body.data.approval._id}/decide`).set('Authorization', `Bearer ${approverToken}`).send({ decision: 'Approved' });
  const invoiceRes = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  return invoiceRes.body.data;
}

async function setFullCompanySettings(suffix) {
  const res = await request(app).put('/api/settings').set('Authorization', `Bearer ${adminToken}`).send({
    companyName: `Phase G Co ${suffix}`,
    companyAddress: '1 Industrial Area',
    companyGstin: '27ABCDE1234F1Z5',
    companyPhone: '9999999999',
    companyEmail: 'billing@phaseg.com',
    companyPan: 'ABCDE1234F',
    bankDetails: { accountName: 'Phase G Co', accountNumber: '000111222333', ifsc: 'HDFC0000001', bankName: 'HDFC Bank', branch: 'Main Branch' },
    companyLogoUrl: approvedImageUrl(`logo-${suffix}`),
    upiQrUrl: approvedImageUrl(`qr-${suffix}`),
    authorizedSignatureUrl: approvedImageUrl(`sig-${suffix}`),
    invoiceTermsAndConditions: `Standard terms ${suffix}`,
    invoiceFooterText: `Footer ${suffix}`,
  });
  expect(res.status).toBe(200);
  return res.body.data;
}

// --- 1/2/3. Admin update + non-Admin denial, both read and write ---

test('1. Admin can update every new company setting', async () => {
  const settings = await setFullCompanySettings('t1');
  expect(settings.companyPan).toBe('ABCDE1234F');
  expect(settings.bankDetails.ifsc).toBe('HDFC0000001');
  expect(settings.upiQrUrl).toBe(approvedImageUrl('qr-t1'));
  expect(settings.authorizedSignatureUrl).toBe(approvedImageUrl('sig-t1'));
  expect(settings.invoiceTermsAndConditions).toBe('Standard terms t1');
  expect(settings.invoiceFooterText).toBe('Footer t1');
});

test('2. Non-Admin cannot update company settings', async () => {
  const res = await request(app).put('/api/settings').set('Authorization', `Bearer ${salesToken}`).send({ companyPan: 'HACKED1234' });
  expect(res.status).toBe(403);
});

test('3. Non-Admin cannot see private company fields', async () => {
  await setFullCompanySettings('t3');
  const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${salesToken}`);
  expect(res.status).toBe(200);
  for (const field of ['companyPan', 'bankDetails', 'upiQrUrl', 'authorizedSignatureUrl', 'invoiceTermsAndConditions', 'invoiceFooterText', 'companyLogoUrl']) {
    expect(res.body.data).not.toHaveProperty(field);
  }
});

// --- 4. Upload authorization ---

test('4. Only Admin can upload to the settings folder', async () => {
  const asSales = await request(app).post('/api/uploads/settings').set('Authorization', `Bearer ${salesToken}`).attach('files', PNG, { filename: 'logo.png', contentType: 'image/png' });
  expect(asSales.status).toBe(403);

  const asAdmin = await request(app).post('/api/uploads/settings').set('Authorization', `Bearer ${adminToken}`).attach('files', PNG, { filename: 'logo.png', contentType: 'image/png' });
  expect(asAdmin.status).toBe(201);
  expect(asAdmin.body.data[0].publicId).toMatch(/^hrwarehouse\/settings\//);
});

// --- 5/6. URL validation ---

test('5. An approved Cloudinary image URL is accepted for logo/QR/signature', async () => {
  const settings = await setFullCompanySettings('t5');
  expect(settings.companyLogoUrl).toBe(approvedImageUrl('logo-t5'));
});

test('6. An external (non-Cloudinary) URL is rejected for logo/QR/signature', async () => {
  const res = await request(app).put('/api/settings').set('Authorization', `Bearer ${adminToken}`).send({ upiQrUrl: 'https://evil.example.com/qr.png' });
  expect(res.status).toBe(400);
});

// --- 7/8. Historical snapshot capture and protection ---

test('7. A new invoice captures every company snapshot field at creation time', async () => {
  const settings = await setFullCompanySettings('t7');
  const invoice = await fullSaleToInvoice();
  const stored = await Invoice.findById(invoice._id);

  expect(stored.seller.name).toBe(settings.companyName);
  expect(stored.seller.gstin).toBe(settings.companyGstin);
  expect(stored.companySnapshot.pan).toBe(settings.companyPan);
  expect(stored.companySnapshot.logoUrl).toBe(settings.companyLogoUrl);
  expect(stored.companySnapshot.upiQrUrl).toBe(settings.upiQrUrl);
  expect(stored.companySnapshot.authorizedSignatureUrl).toBe(settings.authorizedSignatureUrl);
  expect(stored.companySnapshot.footerText).toBe(settings.invoiceFooterText);
  expect(stored.companySnapshot.bankDetails.ifsc).toBe(settings.bankDetails.ifsc);
  expect(stored.termsAndConditions).toBe(settings.invoiceTermsAndConditions);
});

test('8. Updating Settings afterward never changes an already-issued invoice snapshot', async () => {
  await setFullCompanySettings('t8-before');
  const invoice = await fullSaleToInvoice();
  const before = await Invoice.findById(invoice._id);

  await setFullCompanySettings('t8-after');

  const after = await Invoice.findById(invoice._id);
  expect(after.seller.name).toBe(before.seller.name);
  expect(after.companySnapshot.logoUrl).toBe(before.companySnapshot.logoUrl);
  expect(after.companySnapshot.pan).toBe(before.companySnapshot.pan);
  expect(after.termsAndConditions).toBe(before.termsAndConditions);
});

// --- 9/10/11/12. A4/A5 PDF format ---

// supertest only populates res.text for text-ish content types; a PDF
// response needs an explicit binary parser to get a real Buffer back.
function fetchPdf(invoiceId, format) {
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

test('9. A4 PDF generation succeeds', async () => {
  await setFullCompanySettings('t9');
  const invoice = await fullSaleToInvoice();
  const res = await fetchPdf(invoice._id, 'a4');
  expect(res.status).toBe(200);
  expect(Buffer.isBuffer(res.body)).toBe(true);
  expect(res.body.subarray(0, 4).toString('ascii')).toBe('%PDF');
});

test('10. A5 PDF generation succeeds', async () => {
  await setFullCompanySettings('t10');
  const invoice = await fullSaleToInvoice();
  const res = await fetchPdf(invoice._id, 'a5');
  expect(res.status).toBe(200);
  expect(res.body.subarray(0, 4).toString('ascii')).toBe('%PDF');
});

test('11. An invalid format value is rejected, never silently coerced', async () => {
  const invoice = await fullSaleToInvoice();
  const res = await request(app).get(`/api/invoices/${invoice._id}/pdf?format=a3`).set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(400);
});

test('12. Both formats are generated from the exact same invoice number and financial values, never recalculated', async () => {
  const invoice = await fullSaleToInvoice();
  const beforeDoc = await Invoice.findById(invoice._id).lean();

  for (const format of ['a4', 'a5']) {
    const res = await request(app).get(`/api/invoices/${invoice._id}/pdf?format=${format}`).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
  }

  const afterDoc = await Invoice.findById(invoice._id).lean();
  expect(afterDoc.invoiceNumber).toBe(beforeDoc.invoiceNumber);
  expect(afterDoc.grandTotal).toBe(beforeDoc.grandTotal);
  expect(afterDoc.taxableAmount).toBe(beforeDoc.taxableAmount);
  expect(afterDoc.gstAmount).toBe(beforeDoc.gstAmount);
  expect(afterDoc.lineItems).toEqual(beforeDoc.lineItems);
});

// --- 13. Backward compatibility ---

test('13. An invoice predating the companySnapshot field still generates both PDF formats with no error', async () => {
  const invoice = await fullSaleToInvoice();
  // Simulates a genuinely pre-Phase-G invoice: the field never existed on
  // the stored document, not merely emptied - same $unset technique used
  // in commissionSourceSelectionPhaseF.test.js for the old/new invoice
  // distinction.
  await Invoice.updateOne({ _id: invoice._id }, { $unset: { companySnapshot: '' } });

  for (const format of ['a4', 'a5']) {
    const res = await fetchPdf(invoice._id, format);
    expect(res.status).toBe(200);
    expect(res.body.subarray(0, 4).toString('ascii')).toBe('%PDF');
  }
});

// --- 14. Sales Agent / commission details never appear in the PDF ---

// Decompresses every FlateDecode content stream in a raw PDF buffer and
// concatenates the recovered bytes, so a text search below is a genuine
// check of the rendered content (PDFKit compresses streams by default) -
// not a check that would pass merely because the plain string is masked by
// compression.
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
      out.push(raw.toString('latin1')); // not Flate-compressed (e.g. an embedded image) - search it as-is, harmless either way
    }
  }
  return out.join('\n');
}

// PDFKit draws text for the standard (non-embedded) Helvetica fonts this
// renderer uses as PDF hex-string literals, e.g. [<506861736520472053656c
// 6c6572> 0] TJ, not plain "(Phase G Seller)" - confirmed directly from a
// prior failing run of this very test, which showed the raw hex. Each hex
// byte is the font's WinAnsi code point, i.e. plain ASCII for this font, so
// decoding every hex token recovers the actual rendered text.
function extractHexText(streamText) {
  const tokens = streamText.match(/<[0-9a-fA-F]+>/g) || [];
  return tokens.map((tok) => Buffer.from(tok.slice(1, -1), 'hex').toString('latin1')).join('');
}

test('14. Sales Agent name/ID and commission figures never appear in the generated PDF, even when the sale has both', async () => {
  const { generateInvoicePdf } = require('../services/pdfService');
  const { PassThrough } = require('stream');

  const res = new PassThrough();
  res.setHeader = () => {};
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => res.on('end', () => resolve(Buffer.concat(chunks))));

  const SECRET_AGENT_NAME = 'ZZZCONFIDENTIALAGENTZZZ';
  const SECRET_COMMISSION_MARK = 'COMMISSIONAMOUNT99999';
  const fakeInvoice = {
    invoiceNumber: 'HRW-INV-2026-PHASEG',
    type: 'Invoice',
    invoiceDate: new Date('2026-01-01'),
    seller: { name: 'Phase G Seller', address: '1 Test Rd', gstin: 'GST123', phone: '9000000000', email: 'x@x.com' },
    buyerSnapshot: { name: 'Phase G Buyer', address: 'Buyer Rd', gstin: 'GSTBUY', phone: '8000000000' },
    lineItems: [{ description: 'Test Item', sku: 'SKU1', quantity: 1, unitPrice: 1000, discount: 0, gstPercent: 18, taxableAmount: 1000, gstAmount: 180, lineTotal: 1180 }],
    subtotal: 1000,
    discountTotal: 0,
    taxableAmount: 1000,
    gstAmount: 180,
    grandTotal: 1180,
    amountPaid: 0,
    paymentStatus: 'Unpaid',
    termsAndConditions: 'Test terms.',
    // Present on the real Invoice document (Phase F), but must never be
    // read by generateInvoicePdf at all.
    salesAgent: { name: SECRET_AGENT_NAME, agentId: 'AGT-00099' },
    agentCommissionAmount: SECRET_COMMISSION_MARK,
  };

  await generateInvoicePdf(res, fakeInvoice, { format: 'a4' });
  const buffer = await done;
  const streamText = decompressPdfStreams(buffer);
  const decoded = streamText + extractHexText(streamText);

  // Sanity check that decoding actually recovered real rendered text (so
  // the absence checks below are meaningful, not an artifact of empty
  // output or a decode that silently found nothing).
  expect(decoded).toContain('Phase G Seller');
  expect(decoded).toContain('HRW-INV-2026-PHASEG');

  expect(decoded).not.toContain(SECRET_AGENT_NAME);
  expect(decoded).not.toContain('AGT-00099');
  expect(decoded).not.toContain(SECRET_COMMISSION_MARK);
});

// --- 15. Cloudinary asset retention ---

test('15. Replacing the company logo/QR/signature in Settings never deletes the old Cloudinary asset', async () => {
  const before = await setFullCompanySettings('t15-before');
  const invoice = await fullSaleToInvoice();
  const stored = await Invoice.findById(invoice._id);
  expect(stored.companySnapshot.logoUrl).toBe(before.companyLogoUrl);

  mockDestroys.length = 0;
  await setFullCompanySettings('t15-after');

  // The old invoice's snapshot must still point at the original asset...
  const afterReplace = await Invoice.findById(invoice._id);
  expect(afterReplace.companySnapshot.logoUrl).toBe(before.companyLogoUrl);
  // ...and nothing was ever told to delete it from Cloudinary.
  expect(mockDestroys).toHaveLength(0);

  // Explicitly clearing the logo in Settings must also never delete anything.
  const cleared = await request(app).put('/api/settings').set('Authorization', `Bearer ${adminToken}`).send({ companyLogoUrl: '' });
  expect(cleared.status).toBe(200);
  expect(cleared.body.data.companyLogoUrl).toBe('');
  expect(mockDestroys).toHaveLength(0);
  const afterClear = await Invoice.findById(invoice._id);
  expect(afterClear.companySnapshot.logoUrl).toBe(before.companyLogoUrl);
});

// --- Existing Quotation functionality stays compatible ---

test('Quotation creation and PDF download are unaffected by Phase G (no companySnapshot, existing fields unchanged)', async () => {
  await setFullCompanySettings('t-quote');
  const suffix = uniqueSuffix();
  const customer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Quote Customer', phone: `96${suffix}`.slice(0, 10) });
  const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Quote Item', category: 'Electronics', owner: customer.body.data._id, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'Quote Buyer', phone: `95${suffix}`.slice(0, 10) });
  const quotation = await request(app).post('/api/invoices/quotation').set('Authorization', `Bearer ${adminToken}`).send({ item: item.body.data._id, buyer: buyer.body.data._id, unitPrice: 2000 });
  expect(quotation.status).toBe(201);

  // Mongoose auto-vivifies the empty nested bankDetails container even when
  // nothing was ever assigned (companySnapshot is never set for a
  // Quotation - see createQuotation), so the real assertion is on each
  // leaf field, not on companySnapshot's own truthiness.
  const stored = await Invoice.findById(quotation.body.data._id);
  expect(stored.companySnapshot?.pan).toBeFalsy();
  expect(stored.companySnapshot?.logoUrl).toBeFalsy();
  expect(stored.companySnapshot?.upiQrUrl).toBeFalsy();
  expect(stored.companySnapshot?.authorizedSignatureUrl).toBeFalsy();
  expect(stored.companySnapshot?.footerText).toBeFalsy();
  expect(stored.companySnapshot?.bankDetails?.accountNumber).toBeFalsy();

  const pdf = await fetchPdf(quotation.body.data._id, 'a4');
  expect(pdf.status).toBe(200);
  expect(pdf.body.subarray(0, 4).toString('ascii')).toBe('%PDF');
});
