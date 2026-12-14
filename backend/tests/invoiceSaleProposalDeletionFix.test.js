// Bug fix regression suite: Invoice/Sale-Proposal permanent deletion
// deadlock (Bug A) and the Combined Invoice Sale-Proposal deletion blind
// spot (Bug B) - see the prior read-only audit and the approved
// implementation it led to (deleteInvoice/deleteProposal in
// invoiceController.js/saleProposalController.js, assertNoDependents's new
// optional `filter`/`session` support in utils/dependencyGuard.js).
//
// invoiceDeleteWorkflow.test.js and saleProposalDeleteWorkflow.test.js
// already cover: every Payment/AgentCommission/Dispatch/Settlement/
// Approval block, the mandatory-reason/permission/404/audit-log basics,
// and the legacy single-item "Invoice.saleProposal blocks deletion" case.
// This file covers only what those two do not: Reversed-allocation
// history never blocking, exact multi-batch FIFO restoration, the full
// invoice-then-proposal deletion chain, the Combined Invoice blind-spot
// fix itself, an unexpected-ownership rollback, and a concurrency check.
const request = require('supertest');
const Item = require('../models/Item');
const Invoice = require('../models/Invoice');
const SaleProposal = require('../models/SaleProposal');
const StockAllocation = require('../models/StockAllocation');
const AuditLog = require('../models/AuditLog');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

let app;
let adminToken;
let salesToken;
let customerA, customerB;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@deletefix.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;
  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales', email: 'sales@deletefix.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesToken = (await request(app).post('/api/auth/login').send({ email: 'sales@deletefix.com', password: 'SalesPass123' })).body.data.token;

  customerA = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DeleteFix Owner A', phone: `9${Date.now()}`.slice(0, 10) })).body.data._id;
  customerB = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DeleteFix Owner B', phone: `8${Date.now()}`.slice(0, 10) })).body.data._id;
  buyerId = (await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'DeleteFix Buyer', phone: `7${Date.now()}`.slice(0, 10) })).body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeBatchItem(owner, quantity, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `DeleteFix Batch ${Date.now()}-${Math.random()}`, category: 'Electronics', owner,
    trackingType: 'Batch', quantity, purchaseCost: 100, length: 1, width: 1, height: 1, condition: 'Good', ...overrides,
  });
  return res.body.data;
}

async function makeSerializedItem(owner, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `DeleteFix Serialized ${Date.now()}-${Math.random()}`, category: 'Electronics', owner, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

const delInvoice = (id, reason = 'test delete') => request(app).delete(`/api/invoices/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason });
const delProposal = (id, reason = 'test delete') => request(app).delete(`/api/sale-proposals/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason });

describe('Bug A - Invoice deletion deadlock fix', () => {
  test('a Reversed StockAllocation history row never blocks deletion, even though it still exists', async () => {
    const item = await makeSerializedItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    expect(invoiceRes.status).toBe(201);

    // Simulates a historical Reversed allocation left over from some
    // other sale, still pointing at this invoice (the exact shape
    // deleteInvoice's old, status-blind check used to treat as an
    // absolute blocker).
    await StockAllocation.create({
      allocationId: `ALLOC-TESTFIX-${Date.now()}`,
      item: item._id,
      saleProposal: invoiceRes.body.data.saleProposal,
      invoice: invoiceRes.body.data._id,
      batchId: 'FAKE-BATCH',
      quantity: 1,
      unitCost: 10,
      totalCost: 10,
      status: 'Reversed',
      reversedAt: new Date(),
      reversalReason: 'pre-existing historical record for this test',
    });

    const res = await delInvoice(invoiceRes.body.data._id, 'has only a Reversed allocation');
    expect(res.status).toBe(200);
    expect(await Invoice.findById(invoiceRes.body.data._id)).toBeNull();
  });

  test('FIFO restoration goes to the exact original batches when a sale drew from more than one', async () => {
    // Two distinct purchase batches for the same grouped item, added via
    // two separate creates (INV-B's own restock path), so the allocation
    // genuinely spans both in FIFO order.
    const item = await makeBatchItem(customerA, 3);
    await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
      name: item.name, category: item.category, owner: customerA, trackingType: 'Batch', quantity: 4,
      purchaseCost: 200, length: 1, width: 1, height: 1, condition: 'Good',
    }); // same group key -> appends a second batch to the same Item

    const fresh = await Item.findById(item._id);
    expect(fresh.purchaseBatches).toHaveLength(2);
    const [batch1, batch2] = fresh.purchaseBatches;
    expect(fresh.quantity).toBe(7);

    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 500, quantity: 5 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoiceRes = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    expect(invoiceRes.status).toBe(201);

    const afterSale = await Item.findById(item._id);
    expect(afterSale.quantity).toBe(2); // 7 - 5
    const allocations = await StockAllocation.find({ invoice: invoiceRes.body.data._id });
    expect(allocations.length).toBeGreaterThanOrEqual(1); // drew from batch1 fully, then batch2 for the remainder

    const res = await delInvoice(invoiceRes.body.data._id, 'multi-batch FIFO restoration');
    expect(res.status).toBe(200);

    const afterDelete = await Item.findById(item._id);
    expect(afterDelete.quantity).toBe(7); // fully restored
    // Each original batch's own remainingQuantity is back to exactly what
    // it was before the sale - never a blended/averaged adjustment.
    const restoredBatch1 = afterDelete.purchaseBatches.find((b) => b.batchId === batch1.batchId);
    const restoredBatch2 = afterDelete.purchaseBatches.find((b) => b.batchId === batch2.batchId);
    expect(restoredBatch1.remainingQuantity).toBe(batch1.remainingQuantity);
    expect(restoredBatch2.remainingQuantity).toBe(batch2.remainingQuantity);
  });

  test('a Serialized item (no FIFO allocation ever exists) deletes cleanly as a safe no-op through the same new code path', async () => {
    const item = await makeSerializedItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    expect(await StockAllocation.countDocuments({ invoice: invoiceRes.body.data._id })).toBe(0);

    const res = await delInvoice(invoiceRes.body.data._id, 'serialized, no allocation at all');
    expect(res.status).toBe(200);
    expect(await Invoice.findById(invoiceRes.body.data._id)).toBeNull();
  });

  test('repeated/concurrent delete requests for the same invoice never restore stock twice', async () => {
    const item = await makeBatchItem(customerA, 5);
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 500, quantity: 2 });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoiceRes = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    expect(invoiceRes.status).toBe(201);

    // Fired together - MongoDB's own write-conflict handling inside
    // session.withTransaction must ensure exactly one succeeds in
    // restoring stock; the other must see the invoice already gone.
    const [first, second] = await Promise.all([
      delInvoice(invoiceRes.body.data._id, 'race attempt 1'),
      delInvoice(invoiceRes.body.data._id, 'race attempt 2'),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 404]);

    const itemAfter = await Item.findById(item._id);
    expect(itemAfter.quantity).toBe(5); // restored exactly once, not twice
  });

  test('an unexpected-ownership StockAllocation blocks deletion outright and rolls back completely, rather than being force-reversed', async () => {
    const item = await makeSerializedItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    expect(invoiceRes.status).toBe(201);

    // An unrelated, genuinely different proposal - this allocation's
    // `invoice` field is set to THIS invoice, but its `saleProposal` is
    // not one of this invoice's own linked proposals. This should never
    // happen given the data model's own invariants, but the fix must
    // still refuse to silently reverse or ignore it.
    const otherItem = await makeBatchItem(customerB, 5);
    const otherProposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: otherItem._id, buyer: buyerId, proposedPrice: 500, quantity: 1 });
    const unexpected = await StockAllocation.create({
      allocationId: `ALLOC-UNEXPECTED-${Date.now()}`,
      item: otherItem._id,
      saleProposal: otherProposal.body.data._id,
      invoice: invoiceRes.body.data._id, // mismatched on purpose
      batchId: 'WHATEVER',
      quantity: 1,
      unitCost: 10,
      totalCost: 10,
      status: 'Active',
    });

    const res = await delInvoice(invoiceRes.body.data._id, 'has a mismatched-ownership allocation');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/allocation/i);

    // Nothing changed - full rollback.
    expect(await Invoice.findById(invoiceRes.body.data._id)).toBeTruthy();
    const unexpectedAfter = await StockAllocation.findById(unexpected._id);
    expect(unexpectedAfter.status).toBe('Active');
    expect(String(unexpectedAfter.invoice)).toBe(String(invoiceRes.body.data._id));

    // Finding D (Final Review Phase 2): the aborted transaction must never
    // leave a DELETE audit entry behind - recordAudit for the delete only
    // runs after every check in deleteInvoice passes, and it is inside the
    // same transaction as everything else, so the 409 above must mean zero
    // audit rows, not just zero data changes.
    expect(await AuditLog.countDocuments({ entityType: 'Invoice', entityId: invoiceRes.body.data._id, action: 'DELETE' })).toBe(0);
  });
});

describe('Bug B - Combined Invoice Sale-Proposal deletion blind spot fix', () => {
  function createCombined(body) {
    return request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send(body);
  }

  test("an Owner's proposal from a live Combined Invoice is blocked from deletion (previously a blind spot - only the legacy singular field was checked)", async () => {
    const itemA = await makeSerializedItem(customerA);
    const itemB = await makeSerializedItem(customerB);
    const invoiceRes = await createCombined({ buyer: buyerId, items: [{ item: itemA._id, proposedPrice: 1000 }, { item: itemB._id, proposedPrice: 1000 }] });
    expect(invoiceRes.status).toBe(201);
    expect(invoiceRes.body.data.saleProposal).toBeFalsy(); // legacy singular field is never set for a Combined Invoice
    expect(invoiceRes.body.data.saleProposals).toHaveLength(2);

    const proposalAId = invoiceRes.body.data.saleProposals[0];
    const res = await delProposal(proposalAId, 'belongs to a live Combined Invoice');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/invoice/i);
    expect(await SaleProposal.findById(proposalAId)).toBeTruthy();
    expect(await Invoice.findById(invoiceRes.body.data._id)).toBeTruthy();
  });

  test('the lineItems[].saleProposal relationship alone (saleProposals array absent) also blocks deletion', async () => {
    // Directly constructs the narrower of the two Combined-Invoice shapes
    // the fix must catch, to prove the lineItems check works
    // independently of the saleProposals array - current creation code
    // always sets both together, but the dependency check must not
    // silently rely on that invariant.
    const item = await makeSerializedItem(customerA);
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    await SaleProposal.updateOne({ _id: proposal.body.data._id }, { status: 'Converted' });

    const fakeInvoice = await Invoice.create({
      invoiceNumber: `HRW-INV-LINEITEMFIX-${Date.now()}`,
      type: 'Invoice',
      buyer: buyerId,
      seller: { name: 'Test Seller' },
      buyerSnapshot: { name: 'Test Buyer' },
      lineItems: [{ description: 'Test', quantity: 1, unitPrice: 1000, discount: 0, gstPercent: 0, taxableAmount: 1000, gstAmount: 0, lineTotal: 1000, saleProposal: proposal.body.data._id }],
      subtotal: 1000, taxableAmount: 1000, gstAmount: 0, grandTotal: 1000,
    });
    expect(fakeInvoice.saleProposal).toBeFalsy();
    expect(fakeInvoice.saleProposals).toHaveLength(0);

    const res = await delProposal(proposal.body.data._id, 'only lineItems.saleProposal references it');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/invoice/i);
    expect(await SaleProposal.findById(proposal.body.data._id)).toBeTruthy();
  });

  test('an unrelated Invoice never false-positive-blocks a different proposal', async () => {
    const item1 = await makeSerializedItem(customerA);
    const proposal1 = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: item1._id, buyer: buyerId, proposedPrice: 1000 });
    // A second, entirely unrelated proposal with its own invoice.
    const item2 = await makeSerializedItem(customerA);
    const other = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item2._id, buyer: buyerId, proposedPrice: 1500 });
    expect(other.status).toBe(201);

    // proposal1 itself has never been invoiced (still Draft-ish/Submitted,
    // no Approval decided) - deleting it must never be blocked by the
    // unrelated invoice created for a completely different item/proposal.
    const res = await request(app).delete(`/api/sale-proposals/${proposal1.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'unrelated invoice exists elsewhere' });
    // Only the proposal's OWN status/dependency rules apply here (it is
    // 'Submitted', not Draft/Converted) - the point of this test is that
    // the failure, if any, is never caused by the unrelated invoice.
    expect(res.body.message || '').not.toMatch(/invoice/i);
  });

  test('full chain: deleting the Invoice first, then the Sale Proposal, succeeds exactly once each and restores stock exactly once overall', async () => {
    // Direct Sale deliberately never creates an Approval record (no
    // mandatory approval step) - this isolates the exact Invoice/
    // StockAllocation deadlock chain the audit found, with no other
    // dependent to confuse the result. Using the Approval-based flow here
    // instead would always leave a genuine Approval record behind, which
    // correctly blocks deleteProposal on its own merits regardless of
    // this fix - that is a different, already-covered scenario (see
    // saleProposalDeleteWorkflow.test.js's own Approval-dependency test).
    const item = await makeBatchItem(customerA, 5);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 500, quantity: 2 });
    expect(invoiceRes.status).toBe(201);
    const proposalId = invoiceRes.body.data.saleProposal;
    expect(proposalId).toBeTruthy();
    expect(await require('../models/Approval').countDocuments({ saleProposal: proposalId })).toBe(0);

    // Before either delete: this exact deadlock is what the audit found -
    // the proposal is blocked by the invoice, and (pre-fix) the invoice
    // would have been blocked forever by its own stock allocation.
    const blockedProposal = await delProposal(proposalId, 'should still be blocked before invoice is gone');
    expect(blockedProposal.status).toBe(409);

    const invoiceDelete = await delInvoice(invoiceRes.body.data._id, 'resolve the invoice first');
    expect(invoiceDelete.status).toBe(200);
    expect(await Invoice.findById(invoiceRes.body.data._id)).toBeNull();

    const itemAfterInvoiceDelete = await Item.findById(item._id);
    expect(itemAfterInvoiceDelete.quantity).toBe(5); // restored by the invoice-delete step

    const proposalDelete = await delProposal(proposalId, 'now the invoice is gone');
    expect(proposalDelete.status).toBe(200);
    expect(await SaleProposal.findById(proposalId)).toBeNull();

    // Not restored a second time by the proposal-delete step - the
    // allocation was already Reversed by the invoice-delete step, so
    // reverseFifoAllocation's own idempotency correctly finds nothing
    // left to reverse.
    const itemFinal = await Item.findById(item._id);
    expect(itemFinal.quantity).toBe(5);

    // The now-doubly-historical allocation row is finally cleaned up by
    // deleteProposal's own existing cleanup, since the proposal itself is
    // gone now too.
    expect(await StockAllocation.countDocuments({ saleProposal: proposalId })).toBe(0);

    // Finding D (Final Review Phase 2): exactly one DELETE audit row per
    // record, not merely "at least one" - each successful deletion runs
    // its recordAudit call exactly once, inside the same transaction as
    // the delete itself, and the earlier blocked attempt (409, above) must
    // never have added a phantom row of its own.
    expect(await AuditLog.countDocuments({ entityType: 'Invoice', entityId: invoiceRes.body.data._id, action: 'DELETE' })).toBe(1);
    expect(await AuditLog.countDocuments({ entityType: 'SaleProposal', entityId: proposalId, action: 'DELETE' })).toBe(1);
  });
});

// Phase 2 - Final Review Findings Fix, Finding A: createInvoiceFromProposal
// previously only ever re-attached an existing 'Active' StockAllocation
// (the Void case) - it never checked for the newer "no Active allocation
// left because the previous invoice was PERMANENTLY DELETED" case, so
// re-invoicing such a proposal created a brand-new Invoice with zero stock
// tracking while the same units were already free to be sold elsewhere.
// Fixed by re-running commitFifoAllocation (fresh stock validation, inside
// a real transaction) whenever a Batch item's proposal has no 'Active'
// allocation left to reattach.
describe('Final Review Phase 2-A - re-invoicing after permanent Invoice deletion', () => {
  async function approveAndInvoice(itemId, quantity) {
    const proposal = await request(app).post('/api/sale-proposals').set('Authorization', `Bearer ${salesToken}`).send({ item: itemId, buyer: buyerId, proposedPrice: 500, quantity });
    const submit = await request(app).post(`/api/sale-proposals/${proposal.body.data._id}/submit-for-approval`).set('Authorization', `Bearer ${salesToken}`);
    await request(app).post(`/api/approvals/${submit.body.data.approval._id}/decide`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'Approved', remarks: 'ok' });
    const invoiceRes = await request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposal.body.data._id });
    return { proposalId: proposal.body.data._id, invoiceRes };
  }
  const reInvoice = (proposalId) => request(app).post('/api/invoices/from-proposal').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalId });

  test('re-invoicing a proposal after its invoice was permanently deleted re-runs FIFO allocation instead of creating untracked stock', async () => {
    const item = await makeBatchItem(customerA, 10);
    const { proposalId, invoiceRes } = await approveAndInvoice(item._id, 4);
    expect(invoiceRes.status).toBe(201);
    expect(await StockAllocation.countDocuments({ saleProposal: proposalId, status: 'Active' })).toBe(1);

    const del = await delInvoice(invoiceRes.body.data._id, 'permanent delete before re-invoicing');
    expect(del.status).toBe(200);
    expect((await Item.findById(item._id)).quantity).toBe(10); // fully restored
    expect(await StockAllocation.countDocuments({ saleProposal: proposalId, status: 'Active' })).toBe(0);
    expect(await StockAllocation.countDocuments({ saleProposal: proposalId, status: 'Reversed' })).toBe(1);

    const reInvoiceRes = await reInvoice(proposalId);
    expect(reInvoiceRes.status).toBe(201);
    expect(String(reInvoiceRes.body.data._id)).not.toBe(String(invoiceRes.body.data._id));

    // The fix: a FRESH Active StockAllocation must exist, attached to the
    // NEW invoice - never left with zero tracking.
    const freshAllocations = await StockAllocation.find({ saleProposal: proposalId, status: 'Active' });
    expect(freshAllocations.length).toBeGreaterThanOrEqual(1);
    expect(freshAllocations.every((a) => String(a.invoice) === String(reInvoiceRes.body.data._id))).toBe(true);

    const itemAfterReInvoice = await Item.findById(item._id);
    expect(itemAfterReInvoice.quantity).toBe(6); // 10 - 4, drawn again for real this time
  });

  test('re-invoicing after permanent delete is blocked (409), not silently oversold, when current stock is insufficient', async () => {
    const item = await makeBatchItem(customerA, 4);
    const { proposalId, invoiceRes } = await approveAndInvoice(item._id, 4); // takes all 4 units
    const del = await delInvoice(invoiceRes.body.data._id, 'permanent delete, then drain stock');
    expect(del.status).toBe(200);
    expect((await Item.findById(item._id)).quantity).toBe(4); // restored

    // Someone else buys all the stock in the meantime.
    const otherSale = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 500, quantity: 4 });
    expect(otherSale.status).toBe(201);
    expect((await Item.findById(item._id)).quantity).toBe(0);

    const reInvoiceRes = await reInvoice(proposalId);
    expect(reInvoiceRes.status).toBe(409);
    expect(reInvoiceRes.body.message).toMatch(/insufficient stock/i);

    // Nothing from the failed attempt leaked through.
    expect(await Invoice.countDocuments({ saleProposal: proposalId, status: 'Active' })).toBe(0);
    expect(await StockAllocation.countDocuments({ saleProposal: proposalId, status: 'Active' })).toBe(0);
  });

  test('the legacy Void re-invoice path is unchanged: it reattaches the still-Active allocation rather than committing a new one', async () => {
    const item = await makeBatchItem(customerA, 6);
    const { proposalId, invoiceRes } = await approveAndInvoice(item._id, 3);
    const originalAllocation = await StockAllocation.findOne({ saleProposal: proposalId, status: 'Active' });
    expect(originalAllocation).toBeTruthy();

    const voidRes = await request(app).post(`/api/invoices/${invoiceRes.body.data._id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'void for re-invoice test' });
    expect(voidRes.status).toBe(200);
    // Void never reverses the allocation - still Active, same row.
    expect(await StockAllocation.countDocuments({ saleProposal: proposalId, status: 'Active' })).toBe(1);

    const reInvoiceRes = await reInvoice(proposalId);
    expect(reInvoiceRes.status).toBe(201);

    const reattached = await StockAllocation.findById(originalAllocation._id);
    expect(String(reattached.invoice)).toBe(String(reInvoiceRes.body.data._id));
    expect(await StockAllocation.countDocuments({ saleProposal: proposalId, status: 'Active' })).toBe(1); // still exactly one - no fresh commit happened
    expect((await Item.findById(item._id)).quantity).toBe(3); // unchanged by the re-invoice itself
  });

  test('concurrent re-invoicing requests after a permanent delete create exactly one new Invoice and one FIFO allocation, never two', async () => {
    const item = await makeBatchItem(customerA, 10);
    const { proposalId, invoiceRes } = await approveAndInvoice(item._id, 4);
    const del = await delInvoice(invoiceRes.body.data._id, 'permanent delete before concurrent re-invoice');
    expect(del.status).toBe(200);

    const [first, second] = await Promise.all([reInvoice(proposalId), reInvoice(proposalId)]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 201]); // one creates it, the other finds it already exists on retry

    expect(await Invoice.countDocuments({ saleProposal: proposalId, status: 'Active' })).toBe(1);
    expect(await StockAllocation.countDocuments({ saleProposal: proposalId, status: 'Active' })).toBe(1);
    expect((await Item.findById(item._id)).quantity).toBe(6); // drawn exactly once, not twice
  });
});

// Phase 2 - Final Review Findings Fix, Finding B: the Combined Invoice
// Dispatch/Settlement dependency check in deleteInvoice (invoiceProposalIds
// gathering every owner's proposal) was implemented but never actually
// exercised by a Combined Invoice in the test suite - these prove it for
// real, and specifically prove the SECOND owner's proposal is checked too,
// not only the first one found.
describe('Final Review Phase 2-B - Combined Invoice Dispatch/Settlement dependency checks in deleteInvoice', () => {
  function createCombined(body) {
    return request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send(body);
  }

  test('a Combined Invoice is blocked from deletion when ANY linked owner proposal has a Dispatch', async () => {
    const itemA = await makeSerializedItem(customerA);
    const itemB = await makeSerializedItem(customerB);
    const invoiceRes = await createCombined({ buyer: buyerId, items: [{ item: itemA._id, proposedPrice: 1000 }, { item: itemB._id, proposedPrice: 1000 }] });
    expect(invoiceRes.status).toBe(201);
    expect(invoiceRes.body.data.saleProposals).toHaveLength(2);

    // Combined Dispatch creates one Dispatch per line, covering BOTH
    // owners' proposals in one call.
    const dispatchRes = await request(app).post('/api/combined-dispatches').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Combined Dispatch Test St' });
    expect(dispatchRes.status).toBe(201);

    const res = await delInvoice(invoiceRes.body.data._id, 'has a dispatch on one of its owner proposals');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/dispatch/i);
    expect(await Invoice.findById(invoiceRes.body.data._id)).toBeTruthy();
  });

  test('a Combined Invoice is blocked from deletion when only the SECOND owner proposal has a Settlement (the first is clean)', async () => {
    const itemA = await makeSerializedItem(customerA);
    const itemB = await makeSerializedItem(customerB);
    const invoiceRes = await createCombined({ buyer: buyerId, items: [{ item: itemA._id, proposedPrice: 1000 }, { item: itemB._id, proposedPrice: 1000 }] });
    expect(invoiceRes.status).toBe(201);
    const [, proposalBId] = invoiceRes.body.data.saleProposals;

    // Settlement only against the SECOND owner's proposal - the first
    // owner's proposal has nothing blocking it at all. Proves the
    // deleteInvoice check walks every linked proposal, not just
    // proposalIds[0].
    const settlementRes = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: proposalBId });
    expect(settlementRes.status).toBe(201);

    const res = await delInvoice(invoiceRes.body.data._id, 'only the second owner proposal has a settlement');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/settlement/i);
    expect(await Invoice.findById(invoiceRes.body.data._id)).toBeTruthy();
  });
});

// Phase 2 - Final Review Findings Fix, Finding C: the existing "full chain"
// test only ever exercised the legacy single-item (Direct Sale) shape -
// this proves the same delete-Invoice-then-delete-each-Proposal chain also
// works correctly end-to-end for a real Multi-Owner Combined Invoice.
describe('Final Review Phase 2-C - Combined Invoice full delete chain', () => {
  test('deleting a Combined Invoice, then each owner Sale Proposal, succeeds exactly once each and restores FIFO stock exactly once per owner', async () => {
    const itemA = await makeBatchItem(customerA, 5);
    const itemB = await makeBatchItem(customerB, 8);

    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [
        { item: itemA._id, proposedPrice: 500, quantity: 2 },
        { item: itemB._id, proposedPrice: 300, quantity: 3 },
      ],
    });
    expect(invoiceRes.status).toBe(201);
    expect(invoiceRes.body.data.saleProposal).toBeFalsy();
    const [proposalAId, proposalBId] = invoiceRes.body.data.saleProposals;
    expect(proposalAId).toBeTruthy();
    expect(proposalBId).toBeTruthy();

    expect((await Item.findById(itemA._id)).quantity).toBe(3); // 5 - 2
    expect((await Item.findById(itemB._id)).quantity).toBe(5); // 8 - 3

    // Blocked before the invoice is gone, exactly like the legacy chain.
    const blockedA = await request(app).delete(`/api/sale-proposals/${proposalAId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'invoice still exists' });
    expect(blockedA.status).toBe(409);

    const invoiceDelete = await delInvoice(invoiceRes.body.data._id, 'resolve the combined invoice first');
    expect(invoiceDelete.status).toBe(200);
    expect(await Invoice.findById(invoiceRes.body.data._id)).toBeNull();

    // FIFO stock restored exactly once per owner's item.
    expect((await Item.findById(itemA._id)).quantity).toBe(5);
    expect((await Item.findById(itemB._id)).quantity).toBe(8);

    const deleteA = await request(app).delete(`/api/sale-proposals/${proposalAId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'invoice is gone now' });
    const deleteB = await request(app).delete(`/api/sale-proposals/${proposalBId}`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'invoice is gone now' });
    expect(deleteA.status).toBe(200);
    expect(deleteB.status).toBe(200);
    expect(await SaleProposal.findById(proposalAId)).toBeNull();
    expect(await SaleProposal.findById(proposalBId)).toBeNull();

    // Not restored a second time by either proposal-delete step.
    expect((await Item.findById(itemA._id)).quantity).toBe(5);
    expect((await Item.findById(itemB._id)).quantity).toBe(8);
    expect(await StockAllocation.countDocuments({ saleProposal: { $in: [proposalAId, proposalBId] } })).toBe(0);

    expect(await AuditLog.countDocuments({ entityType: 'Invoice', entityId: invoiceRes.body.data._id, action: 'DELETE' })).toBe(1);
    expect(await AuditLog.countDocuments({ entityType: 'SaleProposal', entityId: proposalAId, action: 'DELETE' })).toBe(1);
    expect(await AuditLog.countDocuments({ entityType: 'SaleProposal', entityId: proposalBId, action: 'DELETE' })).toBe(1);
  });
});
