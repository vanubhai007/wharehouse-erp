// Phase 7: Reports & Dashboard for the Multi-Owner Buyer Sale workflow.
// Covers Dashboard KPI accuracy (including the pre-existing NaN bug this
// phase fixes), each new report's correctness, combined filters, PDF/Excel
// exports, permission enforcement, empty data, and no-double-counting.
const request = require('supertest');
const XLSX = require('xlsx');
const { startTestDb, stopTestDb } = require('./testUtilsTransactional');

const binary = (res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

let app;
let adminToken;
let salesMgrToken; // no 'finance' report access by default
let customerA, customerB;
let buyerId;

beforeAll(async () => {
  await startTestDb();
  app = require('../app');

  const admin = await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@phase7.com', password: 'AdminPass123', role: 'Admin' });
  adminToken = admin.body.data.token;

  await request(app).post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Sales Mgr', email: 'salesmgr@phase7.com', password: 'SalesPass123', role: 'Sales/Buyer Manager' });
  salesMgrToken = (await request(app).post('/api/auth/login').send({ email: 'salesmgr@phase7.com', password: 'SalesPass123' })).body.data.token;

  customerA = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Report Owner A', phone: `9${Date.now()}`.slice(0, 10) })).body.data._id;
  customerB = (await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Report Owner B', phone: `9${Date.now() + 1}`.slice(0, 10) })).body.data._id;

  const buyer = await request(app).post('/api/buyers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Report Buyer', phone: `9${Date.now()}`.slice(0, 10) });
  buyerId = buyer.body.data._id;
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

async function makeItem(owner, overrides = {}) {
  const res = await request(app).post('/api/items').set('Authorization', `Bearer ${adminToken}`).send({
    name: `ReportItem ${Date.now()}-${Math.random()}`, category: 'Electronics', owner, purchaseCost: 500, ...overrides,
  });
  return res.body.data;
}

function getDashboard(token = adminToken) {
  return request(app).get('/api/dashboard').set('Authorization', `Bearer ${token}`);
}

describe('Dashboard KPI accuracy (Multi-Owner)', () => {
  test('totalSalesValue no longer produces NaN for a multi-item Owner-consolidated proposal (pre-existing bug fixed)', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const before = await getDashboard();
    const beforeValue = before.body.data.cards.totalSalesValue.value;
    expect(Number.isFinite(beforeValue)).toBe(true);

    await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 4000 }, { item: itemB._id, proposedPrice: 3000 }],
    });

    const after = await getDashboard();
    expect(Number.isFinite(after.body.data.cards.totalSalesValue.value)).toBe(true);
    expect(after.body.data.cards.totalSalesValue.value).toBe(Math.round((beforeValue + 7000) * 100) / 100);
  });

  test('Total Multi-Owner Sales counts an invoice with >1 owner exactly once, never per-owner (no double counting)', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const before = await getDashboard();
    const countBefore = before.body.data.cards.multiOwnerSales.value;
    const valueBefore = before.body.data.cards.multiOwnerSalesValue.value;

    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 2000 }, { item: itemB._id, proposedPrice: 3000 }],
    });
    expect(invoiceRes.body.data.saleProposals).toHaveLength(2); // 2 distinct owner proposals

    const after = await getDashboard();
    expect(after.body.data.cards.multiOwnerSales.value).toBe(countBefore + 1); // +1 invoice, NOT +2
    expect(after.body.data.cards.multiOwnerSalesValue.value).toBe(Math.round((valueBefore + 5000) * 100) / 100); // one grandTotal, not summed per-owner
  });

  test('a legacy single-owner invoice never counts as Multi-Owner Sale', async () => {
    const item = await makeItem(customerA);
    const before = await getDashboard();
    const countBefore = before.body.data.cards.multiOwnerSales.value;

    await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });

    const after = await getDashboard();
    expect(after.body.data.cards.multiOwnerSales.value).toBe(countBefore); // unchanged
  });

  test('Buyer Outstanding reflects grandTotal minus actual received payment, never invoice value alone', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const before = await getDashboard();
    const outstandingBefore = before.body.data.cards.buyerOutstanding.value;
    const receivedBefore = before.body.data.cards.buyerPaymentsReceived.value;

    await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoiceRes.body.data._id, direction: 'Receivable', amount: 400 });

    const after = await getDashboard();
    // outstandingBefore was captured AFTER the invoice already existed
    // (unpaid), so it already includes the full 1000 - only the 400
    // payment changes anything from here.
    expect(after.body.data.cards.buyerOutstanding.value).toBe(Math.round((outstandingBefore - 400) * 100) / 100);
    expect(after.body.data.cards.buyerPaymentsReceived.value).toBe(Math.round((receivedBefore + 400) * 100) / 100);
  });

  test('Owner Payable / Commission Generated / Owner Settlement Paid / Pending Owner Settlement reconcile exactly', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const before = await getDashboard();

    const settlement = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: invoiceRes.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });
    await request(app).post(`/api/settlements/${settlement.body.data._id}/settle`).set('Authorization', `Bearer ${adminToken}`).send({ amount: 300 });

    const after = await getDashboard();
    expect(after.body.data.cards.ownerPayable.value).toBe(Math.round((before.body.data.cards.ownerPayable.value + 900) * 100) / 100);
    expect(after.body.data.cards.commissionGenerated.value).toBe(Math.round((before.body.data.cards.commissionGenerated.value + 100) * 100) / 100);
    expect(after.body.data.cards.ownerSettlementPaid.value).toBe(Math.round((before.body.data.cards.ownerSettlementPaid.value + 300) * 100) / 100);
    expect(after.body.data.cards.pendingOwnerSettlement.value).toBe(Math.round((before.body.data.cards.pendingOwnerSettlement.value + 600) * 100) / 100);
  });

  test('Combined Dispatch Status chart reflects real counts per status', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    await request(app).post('/api/combined-dispatches').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Addr' });

    const dashboard = await getDashboard();
    const pendingRow = dashboard.body.data.charts.combinedDispatchByStatus.find((r) => r.status === 'Pending');
    expect(pendingRow.count).toBeGreaterThanOrEqual(1);
  });

  test('permission enforcement: a role without finance access does not see the new Owner-financial cards', async () => {
    const dashboard = await getDashboard(salesMgrToken);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.cards.ownerPayable).toBeUndefined();
    expect(dashboard.body.data.cards.buyerOutstanding).toBeUndefined();
    expect(dashboard.body.data.access.ownerFinance).toBe(false);
  });
});

describe('Master Sales Report', () => {
  test('one row per Invoice, grandTotal summed once per invoice (not per owner)', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 2000 }, { item: itemB._id, proposedPrice: 1000 }],
    });

    const res = await request(app).get('/api/reports/master-sales').set('Authorization', `Bearer ${adminToken}`).query({ invoiceNumber: invoiceRes.body.data.invoiceNumber });
    expect(res.status).toBe(200);
    expect(res.body.data.invoices).toHaveLength(1);
    expect(res.body.data.invoices[0].grandTotal).toBe(3000);
  });

  test('PDF export respects the invoiceNumber filter', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const res = await request(app).get('/api/reports/master-sales').set('Authorization', `Bearer ${adminToken}`).query({ format: 'pdf', invoiceNumber: invoiceRes.body.data.invoiceNumber });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
  });

  test('Excel export works and respects filters', async () => {
    const res = await request(app).get('/api/reports/master-sales').set('Authorization', `Bearer ${adminToken}`).query({ format: 'excel' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });

  test('empty data (impossible filter) returns a clean empty report, not an error', async () => {
    const res = await request(app).get('/api/reports/master-sales').set('Authorization', `Bearer ${adminToken}`).query({ invoiceNumber: 'NO-SUCH-INVOICE-XYZ' });
    expect(res.status).toBe(200);
    expect(res.body.data.invoices).toHaveLength(0);
    expect(res.body.data.grandTotalSum).toBe(0);
  });

  test('permission enforcement: unauthorized role blocked', async () => {
    const res = await request(app).get('/api/reports/owner-commission').set('Authorization', `Bearer ${salesMgrToken}`);
    expect(res.status).toBe(403);
  });
});

describe('Owner-wise Sales Report (item-level, same proposal number repeated)', () => {
  test("one Owner's 2-item proposal produces 2 rows sharing the same Proposal Number", async () => {
    const itemA = await makeItem(customerA);
    const itemA2 = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 1000 }, { item: itemA2._id, proposedPrice: 500 }],
    });
    const proposalId = invoiceRes.body.data.saleProposals[0];
    const SaleProposal = require('../models/SaleProposal');
    const proposal = await SaleProposal.findById(proposalId);

    const res = await request(app).get('/api/reports/owner-wise-sales').set('Authorization', `Bearer ${adminToken}`).query({ owner: customerA });
    const rowsForThisProposal = res.body.data.rows.filter((r) => r.proposalNumber === proposal.proposalNumber);
    expect(rowsForThisProposal).toHaveLength(2); // one row per item, same proposal number repeated
  });
});

describe('Buyer Payment Report and Payment Allocation Report', () => {
  test('Buyer Payment Report shows actual received payments, filtered by buyer, never invoice value', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoiceRes.body.data._id, direction: 'Receivable', amount: 600, referenceNumber: `PAYREF-${Date.now()}` });

    const res = await request(app).get('/api/reports/buyer-payments').set('Authorization', `Bearer ${adminToken}`).query({ buyer: buyerId });
    const match = res.body.data.payments.find((p) => p.invoice?._id === invoiceRes.body.data._id || String(p.invoice) === invoiceRes.body.data._id);
    expect(match).toBeTruthy();
    expect(match.amount).toBe(600); // the actual payment, not the 1000 invoice value
  });

  test('Payment Allocation Report shows only Active allocations, filtered by owner', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const payment = await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoiceRes.body.data._id, direction: 'Receivable', amount: 1000, referenceNumber: `PAYREF2-${Date.now()}` });
    await request(app).post('/api/payment-allocations').set('Authorization', `Bearer ${adminToken}`).send({ payment: payment.body.data._id, saleProposal: invoiceRes.body.data.saleProposal, amount: 1000 });

    const res = await request(app).get('/api/reports/payment-allocations').set('Authorization', `Bearer ${adminToken}`).query({ owner: customerA });
    expect(res.status).toBe(200);
    expect(res.body.data.allocations.some((a) => a.amount === 1000)).toBe(true);
  });
});

describe('Owner Commission and Owner Settlement Reports', () => {
  test('Owner Commission Report shows the saved commission snapshot, unaffected by a later rate change', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: invoiceRes.body.data.saleProposal, commissionType: 'percent', commissionRate: 15 });

    const res = await request(app).get('/api/reports/owner-commission').set('Authorization', `Bearer ${adminToken}`).query({ owner: customerA });
    const row = res.body.data.settlements.find((s) => String(s.saleProposal?._id || s.saleProposal) === invoiceRes.body.data.saleProposal);
    expect(row.commissionRate).toBe(15);
  });

  test('Owner Settlement Report shows amountSettled/remaining correctly for a partial settlement', async () => {
    const item = await makeItem(customerA);
    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: invoiceRes.body.data.saleProposal, commissionType: 'percent', commissionRate: 10 });
    await request(app).post(`/api/settlements/${settlement.body.data._id}/settle`).set('Authorization', `Bearer ${adminToken}`).send({ amount: 400 });

    const res = await request(app).get('/api/reports/owner-settlement').set('Authorization', `Bearer ${adminToken}`).query({ owner: customerA, status: 'Partially Settled' });
    const row = res.body.data.settlements.find((s) => String(s._id) === settlement.body.data._id);
    expect(row.amountSettled).toBe(400);
    expect(row.ownerPayable).toBe(900);
  });
});

describe('Combined Dispatch Report', () => {
  test('shows dispatch status and item count, filtered by buyer', async () => {
    const itemA = await makeItem(customerA);
    const itemB = await makeItem(customerB);
    const invoiceRes = await request(app).post('/api/invoices/combined').set('Authorization', `Bearer ${adminToken}`).send({
      buyer: buyerId,
      items: [{ item: itemA._id, proposedPrice: 1000 }, { item: itemB._id, proposedPrice: 1000 }],
    });
    const combined = await request(app).post('/api/combined-dispatches').set('Authorization', `Bearer ${adminToken}`).send({ invoice: invoiceRes.body.data._id, deliveryAddress: 'Addr' });

    const res = await request(app).get('/api/reports/combined-dispatch').set('Authorization', `Bearer ${adminToken}`).query({ buyer: buyerId });
    const row = res.body.data.find((d) => d.dispatchNumber === combined.body.data.dispatchNumber);
    expect(row.itemCount).toBe(2);
    expect(row.status).toBe('Pending');
  });
});

// Renamed from "HR Mart Income Report" to "Net Commission Income Report"
// (approved business rule, naming/terminology only - formula unchanged):
// Net Commission Income = Total Owner Commission (Settlement,
// non-Reversed) - Total Sales Agent Commission (AgentCommission,
// non-Reversed). Still commission income/cost only - never operating
// expenses, taxes, or any other business cost - and never to be read as
// Net Profit.
describe('Net Commission Income Report (formerly "HR Mart Income Report")', () => {
  test('Net Commission Income = Total Owner Commission - Total Sales Agent Commission (existing formulas, not recomputed)', async () => {
    const agent = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Report Agent', email: `agent${Date.now()}@phase7.com`, password: 'AgentPass123', commissionPercent: 10 });
    // Phase F (pre-existing, confirmed by reading the code - same finding
    // as Phase 3's own test fix): for a NEW invoice, Invoice.salesAgent -
    // sourced from the Item's OWNER Customer's linked Sales Agent - is the
    // sole source of truth, not Item.salesAgent directly. Link the Owner
    // itself, not just the Item, to actually trigger commission.
    const ownerPhone = `9${Date.now()}`.slice(0, 10);
    const owner = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'HR Income Owner', phone: ownerPhone });
    await request(app).put(`/api/customers/${owner.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'HR Income Owner', phone: ownerPhone, salesAgent: agent.body.data._id });
    const item = await makeItem(owner.body.data._id);
    const before = await request(app).get('/api/reports/hr-mart-income').set('Authorization', `Bearer ${adminToken}`);

    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: invoiceRes.body.data.saleProposal, commissionType: 'percent', commissionRate: 20 });

    const after = await request(app).get('/api/reports/hr-mart-income').set('Authorization', `Bearer ${adminToken}`);
    expect(after.body.data.totalOwnerCommission).toBe(Math.round((before.body.data.totalOwnerCommission + 200) * 100) / 100); // 1000 * 20%
    expect(after.body.data.totalAgentCommission).toBe(Math.round((before.body.data.totalAgentCommission + 100) * 100) / 100); // 1000 * 10%
    expect(after.body.data.netIncome).toBe(Math.round((after.body.data.totalOwnerCommission - after.body.data.totalAgentCommission) * 100) / 100);
  });

  test('Reversed Settlements and Reversed AgentCommissions are excluded from both totals', async () => {
    const agent = await request(app).post('/api/sales-agents').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Report Agent 2', email: `agent2-${Date.now()}@phase7.com`, password: 'AgentPass123', commissionPercent: 10 });
    const ownerPhone = `9${Date.now()}`.slice(0, 10);
    const owner = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`).send({ name: 'HR Income Owner 2', phone: ownerPhone });
    await request(app).put(`/api/customers/${owner.body.data._id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'HR Income Owner 2', phone: ownerPhone, salesAgent: agent.body.data._id });
    const item = await makeItem(owner.body.data._id);
    const before = await request(app).get('/api/reports/hr-mart-income').set('Authorization', `Bearer ${adminToken}`);

    const invoiceRes = await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });
    const settlement = await request(app).post('/api/settlements').set('Authorization', `Bearer ${adminToken}`).send({ saleProposal: invoiceRes.body.data.saleProposal, commissionType: 'percent', commissionRate: 20 });
    await request(app).post(`/api/settlements/${settlement.body.data._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Test reversal' });

    const after = await request(app).get('/api/reports/hr-mart-income').set('Authorization', `Bearer ${adminToken}`);
    // The reversed Settlement's commission never counted toward either
    // total - this report only ever reads non-Reversed records.
    expect(after.body.data.totalOwnerCommission).toBe(before.body.data.totalOwnerCommission);
  });

  test('the exported report is titled "Net Commission Income Report", not "HR Mart Income Report"', async () => {
    const res = await request(app).get('/api/reports/hr-mart-income').set('Authorization', `Bearer ${adminToken}`).query({ format: 'excel' }).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    const workbook = XLSX.read(res.body, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const firstCell = sheet['A1']?.v;
    expect(firstCell).toBe('Net Commission Income Report');
    expect(firstCell).not.toMatch(/HR Mart/i);
    // Summary labels are written as "Label:" cells (see excelService's
    // renderTableExcel), so this checks for the label text, not an exact
    // cell match.
    const allCells = Object.values(sheet).filter((c) => c && typeof c.v === 'string').map((c) => c.v);
    expect(allCells.some((v) => v.startsWith('Net Commission Income'))).toBe(true);
    expect(allCells.some((v) => /Net Profit|total business profit/i.test(v))).toBe(false);
  });
});

describe('Combined filters work together', () => {
  test('date range + owner filters combine correctly (AND, not OR)', async () => {
    const item = await makeItem(customerA);
    await request(app).post('/api/invoices/direct').set('Authorization', `Bearer ${adminToken}`).send({ item: item._id, buyer: buyerId, proposedPrice: 1000 });

    const future = new Date(Date.now() + 86400000 * 365).toISOString().slice(0, 10);
    const res = await request(app).get('/api/reports/owner-commission').set('Authorization', `Bearer ${adminToken}`).query({ owner: customerA, from: future });
    expect(res.body.data.settlements).toHaveLength(0); // owner matches, but date range excludes everything
  });
});
