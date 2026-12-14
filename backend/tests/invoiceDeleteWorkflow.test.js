// Permanent Invoice Delete: covers authorized/unauthorized delete, the
// Role & Permission module grant path, the mandatory reason, every
// dependency-based rejection (payment, agent commission, stock allocation,
// dispatch, settlement), that nothing is ever partially deleted or
// orphaned, that duplicate/repeat requests are handled safely, and that
// Void/Cancel stay completely independent of Delete.
const request = require('supertest');
const Item = require('../models/Item');
const AuditLog = require('../models/AuditLog');
const Payment = require('../models/Payment');
const AgentCommission = require('../models/AgentCommission');
const StockAllocation = require('../models/StockAllocation');
const Dispatch = require('../models/Dispatch');
const Settlement = require('../models/Settlement');
const Invoice = require('../models/Invoice');
// createPayment/Sales Agent creation/Settlement all use a transaction -
// same reason every other test file exercising any of those already uses
// the replica-set harness.
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let accountsToken;
let salesToken;
let customerId; // no linked Sales Agent - commission-free
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@invdelete.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Accounts', email: 'accounts@invdelete.com', password: 'AccountsPass123', role: 'Accounts' });
  accountsToken = (await request(app).post('/api/auth/login').send({ email: 'accounts@invdelete.com', password: 'AccountsPass123' })).body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@invdelete.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@invdelete.com', password: 'SalesPass123' })).body.data.token;

  customerId = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'InvDelete Owner', phone: '9444400001' })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${salesToken}`).send({ name: 'InvDelete Buyer', phone: '9444400002' })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

// Serialized item, commission-free owner, no payment/dispatch/settlement -
// the baseline "eligible" invoice every positive-path test starts from.
async function createEligibleInvoice(price) {
  const item = await request(app)
    .post('/api/items')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: `InvDelete Item ${Date.now()}-${Math.random()}`, category: 'Electronics', owner: customerId, purchaseCost: 1000 });
  await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
  const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: price });
  const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
  await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
  const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
  return { invoice: invoice.body.data, itemId: item.body.data._id, proposalId: proposal.body.data._id };
}

const del = (id, token, reason) => request(app).delete(`/api/invoices/${id}`).set('Authorization', `Bearer ${token}`).send(reason === undefined ? {} : { reason });

describe('The permission payload the frontend actually consumes', () => {
  // This is exactly what AuthContext.jsx's loadPermissions() fetches on
  // login/page load, and what InvoiceList.jsx/InvoiceView.jsx's
  // can('invoices', 'singleDelete') reads - on a freshly seeded role
  // matrix (every test run, and any newly-seeded database), Admin must
  // already have it true by default, with every other role false.
  test("GET /api/permissions/mine reports Admin's 'invoices' module with singleDelete true, on a freshly seeded role matrix", async () => {
    const res = await request(app).get('/api/permissions/mine').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const invoicesModule = res.body.data.find((m) => m.module === 'invoices');
    expect(invoicesModule).toBeTruthy();
    expect(invoicesModule.singleDelete).toBe(true);
  });

  test("the same payload for Sales/Buyer Manager (not granted by default) has the 'invoices' module present but singleDelete false", async () => {
    const res = await request(app).get('/api/permissions/mine').set('Authorization', `Bearer ${salesToken}`);
    expect(res.status).toBe(200);
    const invoicesModule = res.body.data.find((m) => m.module === 'invoices');
    expect(invoicesModule).toBeTruthy();
    expect(invoicesModule.singleDelete).toBe(false);
  });

  test("the Manage Permissions table (GET /api/permissions) shows an 'invoices' row for every role, Admin defaulted true and every other role false", async () => {
    const res = await request(app).get('/api/permissions').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    for (const row of res.body.data) {
      const invoicesModule = row.modules.find((m) => m.module === 'invoices');
      expect(invoicesModule).toBeTruthy();
      expect(invoicesModule.singleDelete).toBe(row.role === 'Admin');
    }
  });

  test('every other module on every role is completely unaffected by the new invoices module appearing', async () => {
    const res = await request(app).get('/api/permissions').set('Authorization', `Bearer ${adminToken}`);
    const accountsRow = res.body.data.find((r) => r.role === 'Accounts');
    const customersModule = accountsRow.modules.find((m) => m.module === 'customers');
    expect(customersModule.create).toBe(true); // Accounts already manages customers by default
    // 11 pre-existing modules + invoices + ownerRent (Owner Space Rent
    // Management, Phase 1a) - this count grows as new modules are added;
    // the point of this test is that CUSTOMERS' own permissions are
    // unaffected by a sibling module appearing, not the exact count.
    expect(accountsRow.modules).toHaveLength(13);
  });
});

describe('Authorization', () => {
  test('Admin can delete an eligible invoice, with a confirming reason, and it is truly gone (not soft-deleted)', async () => {
    const { invoice } = await createEligibleInvoice(2000);
    const res = await del(invoice._id, adminToken, 'created by mistake');
    expect(res.status).toBe(200);

    const gone = await Invoice.findById(invoice._id);
    expect(gone).toBeNull();

    const audit = await AuditLog.findOne({ entityType: 'Invoice', entityId: invoice._id, action: 'DELETE' });
    expect(audit).toBeTruthy();
    expect(audit.remarks).toBe('created by mistake');
  });

  test('Accounts and Sales/Buyer Manager - neither has invoice-delete permission by default - cannot delete (403), and the invoice survives', async () => {
    const { invoice } = await createEligibleInvoice(2100);
    for (const token of [accountsToken, salesToken]) {
      const res = await del(invoice._id, token, 'trying anyway');
      expect(res.status).toBe(403);
    }
    expect(await Invoice.findById(invoice._id)).toBeTruthy();
  });

  test('a request without a login is rejected, and the invoice survives', async () => {
    const { invoice } = await createEligibleInvoice(2150);
    const res = await request(app).delete(`/api/invoices/${invoice._id}`).send({ reason: 'no auth' });
    expect(res.status).toBe(401);
    expect(await Invoice.findById(invoice._id)).toBeTruthy();
  });

  test('a reason is mandatory (400), and the invoice survives', async () => {
    const { invoice } = await createEligibleInvoice(2200);
    const noBody = await del(invoice._id, adminToken, undefined);
    expect(noBody.status).toBe(400);
    const blankReason = await del(invoice._id, adminToken, '   ');
    expect(blankReason.status).toBe(400);
    expect(await Invoice.findById(invoice._id)).toBeTruthy();
  });

  test('Admin can grant invoice-delete to another role via Manage Permissions, and that role can then delete', async () => {
    const grant = await request(app)
      .put('/api/permissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'Accounts', modules: [{ module: 'invoices', singleDelete: true }] });
    expect(grant.status).toBe(200);

    const { invoice } = await createEligibleInvoice(2300);
    const res = await del(invoice._id, accountsToken, 'now explicitly granted');
    expect(res.status).toBe(200);
    expect(await Invoice.findById(invoice._id)).toBeNull();

    // Revert the grant so it never leaks into a later test in this file.
    const revert = await request(app)
      .put('/api/permissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'Accounts', modules: [{ module: 'invoices', singleDelete: false }] });
    expect(revert.status).toBe(200);
    const stillBlocked = await createEligibleInvoice(2310);
    expect((await del(stillBlocked.invoice._id, accountsToken, 'should be blocked again')).status).toBe(403);
  });

  test('a nonexistent invoice id is a 404, not a 500 - and a repeated delete of an already-deleted invoice is also a safe 404, not a crash or a double-audit', async () => {
    const { invoice } = await createEligibleInvoice(2400);
    const first = await del(invoice._id, adminToken, 'first delete');
    expect(first.status).toBe(200);

    const second = await del(invoice._id, adminToken, 'second delete attempt');
    expect(second.status).toBe(404);

    const auditCount = await AuditLog.countDocuments({ entityType: 'Invoice', entityId: invoice._id, action: 'DELETE' });
    expect(auditCount).toBe(1);
  });
});

describe('Dependency restrictions - nothing is ever orphaned or partially deleted', () => {
  test('an invoice with an active Payment cannot be deleted (409), explains the dependency, and both records survive unchanged', async () => {
    const { invoice } = await createEligibleInvoice(2500);
    const payment = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 500 });
    expect(payment.status).toBe(201);

    const res = await del(invoice._id, adminToken, 'has a payment');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/payment/i);

    expect(await Invoice.findById(invoice._id)).toBeTruthy();
    expect(await Payment.findById(payment.body.data._id)).toBeTruthy();
  });

  test('an invoice with a Void payment still cannot be deleted - even a voided payment record must never be orphaned', async () => {
    const { invoice } = await createEligibleInvoice(2550);
    const payment = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ invoice: invoice._id, direction: 'Receivable', amount: 300 });
    const voided = await request(app).post(`/api/payments/${payment.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test void' });
    expect(voided.status).toBe(200);

    const res = await del(invoice._id, adminToken, 'has a voided payment');
    expect(res.status).toBe(409);
    expect(await Invoice.findById(invoice._id)).toBeTruthy();
  });

  test('an invoice whose sale earned an Agent Commission cannot be deleted (409), and the commission survives unchanged', async () => {
    const agent = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Del Test Agent', email: `agent${Date.now()}@invdelete.com`, password: 'AgentPass123', commissionPercent: 10 });
    expect(agent.status).toBe(201);
    const agentCustomer = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Agent-Linked Owner', phone: `9555${Date.now()}`.slice(0, 10), salesAgent: agent.body.data._id });

    const item = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({ name: `Commission Item ${Date.now()}`, category: 'Electronics', owner: agentCustomer.body.data._id, purchaseCost: 1000 });
    await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: 2600 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    expect(invoice.status).toBe(201);

    const commission = await AgentCommission.findOne({ invoice: invoice.body.data._id });
    expect(commission).toBeTruthy();

    const res = await del(invoice.body.data._id, adminToken, 'has a commission');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/commission/i);
    expect(await Invoice.findById(invoice.body.data._id)).toBeTruthy();
    expect(await AgentCommission.findById(commission._id)).toBeTruthy();
  });

  test('an invoice with a Dispatch for the same sale cannot be deleted (409), and the Dispatch survives unchanged', async () => {
    const { invoice, proposalId } = await createEligibleInvoice(2700);
    const dispatch = await request(app)
      .post('/api/dispatches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ saleProposal: proposalId, deliveryAddress: '123 Del Test St', deliveryContactName: 'Contact', deliveryContactPhone: '9000000098' });
    expect(dispatch.status).toBe(201);

    const res = await del(invoice._id, adminToken, 'has a dispatch');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/dispatch/i);

    expect(await Invoice.findById(invoice._id)).toBeTruthy();
    expect(await Dispatch.findById(dispatch.body.data._id)).toBeTruthy();
  });

  // Bug fix (Invoice/Sale-Proposal deletion deadlock): this used to assert
  // a 409 here - a real StockAllocation was treated as an absolute,
  // never-resolvable blocker, and the only code that ever removed one
  // (deleteProposal) itself refused to run while this exact Invoice still
  // existed - a genuine deadlock with no payment, no commission, no
  // dispatch, no settlement, and nothing else blocking either side. Fixed:
  // deleteInvoice now safely reverses an eligible Active allocation itself
  // (reusing the same reverseFifoAllocation the Sale-Proposal cancel/
  // delete paths already use) before deleting, in the same transaction.
  test('an invoice for a Batch item (with a real, otherwise-unblocked stock allocation) is now deleted - the allocation is safely reversed, not left as a permanent blocker', async () => {
    const item = await request(app)
      .post('/api/items')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Batch Del Item ${Date.now()}`, category: 'Electronics', owner: customerId, purchaseCost: 100, trackingType: 'Batch', quantity: 5, length: 1, width: 1, height: 1, condition: 'Good' });
    await Item.updateOne({ _id: item.body.data._id }, { status: 'Available for Sale' });
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item.body.data._id, buyer: buyerId, proposedPrice: 500, quantity: 2 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoice = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    expect(invoice.status).toBe(201);

    const allocation = await StockAllocation.findOne({ invoice: invoice.body.data._id });
    expect(allocation).toBeTruthy();
    expect(allocation.status).toBe('Active');
    expect(allocation.quantity).toBe(2);
    const itemAfterAllocation = await Item.findById(item.body.data._id);
    expect(itemAfterAllocation.quantity).toBe(3); // 5 - 2 allocated

    const res = await del(invoice.body.data._id, adminToken, 'has a reversible stock allocation');
    expect(res.status).toBe(200);
    expect(await Invoice.findById(invoice.body.data._id)).toBeNull();

    // The allocation row is kept (historical trace) but Reversed, with its
    // `invoice` back-reference cleared rather than left dangling at a
    // now-deleted Invoice. The exact allocated quantity is restored to the
    // exact batch it came from.
    const allocationAfter = await StockAllocation.findById(allocation._id);
    expect(allocationAfter).toBeTruthy();
    expect(allocationAfter.status).toBe('Reversed');
    expect(allocationAfter.invoice).toBeUndefined();
    expect(allocationAfter.reversalReason).toMatch(/permanently deleted/i);
    const itemAfterDelete = await Item.findById(item.body.data._id);
    expect(itemAfterDelete.quantity).toBe(5);
  });

  test('an invoice whose sale has a Settlement record cannot be deleted (409), and the Settlement survives unchanged', async () => {
    const { invoice, proposalId } = await createEligibleInvoice(2800);
    const settlement = await request(app)
      .post('/api/settlements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ saleProposal: proposalId });
    expect(settlement.status).toBe(201);

    const res = await del(invoice._id, adminToken, 'has a settlement');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/settlement/i);

    expect(await Invoice.findById(invoice._id)).toBeTruthy();
    expect(await Settlement.findById(settlement.body.data._id)).toBeTruthy();
  });
});

describe('Void/Cancel remain completely independent of Delete', () => {
  test('deleting does not require voiding first, and voiding does not block a later delete of that same (now Void) invoice', async () => {
    const { invoice } = await createEligibleInvoice(2900);
    const voided = await request(app).post(`/api/invoices/${invoice._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'void before delete test' });
    expect(voided.status).toBe(200);

    const res = await del(invoice._id, adminToken, 'delete the voided invoice');
    expect(res.status).toBe(200);
    expect(await Invoice.findById(invoice._id)).toBeNull();
  });

  test('voiding a different, still-Active invoice continues to work normally after a delete has happened elsewhere', async () => {
    const { invoice: deleted } = await createEligibleInvoice(2950);
    await del(deleted._id, adminToken, 'unrelated delete');

    const { invoice: stillActive } = await createEligibleInvoice(2960);
    const voided = await request(app).post(`/api/invoices/${stillActive._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'void still works' });
    expect(voided.status).toBe(200);
    expect(voided.body.data.status).toBe('Void');
  });
});
