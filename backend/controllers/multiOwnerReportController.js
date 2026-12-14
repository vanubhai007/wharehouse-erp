const Invoice = require('../models/Invoice');
const SaleProposal = require('../models/SaleProposal');
const Payment = require('../models/Payment');
const PaymentAllocation = require('../models/PaymentAllocation');
const Settlement = require('../models/Settlement');
const AgentCommission = require('../models/AgentCommission');
const CombinedDispatch = require('../models/CombinedDispatch');
const Customer = require('../models/Customer');
const Buyer = require('../models/Buyer');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { searchRegex } = require('../utils/searchRegex');
const { generateTablePdf, assertPdfRowLimit, formatINR, formatDateIST } = require('../services/pdfService');
const { generateTableExcel } = require('../services/excelService');

// Phase 7 (Reports & Dashboard): every report in this file covers BOTH a
// Multi-Owner Combined Invoice and an ordinary legacy single-owner
// invoice identically, following the exact same pattern every Phase 2+
// feature already established - a legacy invoice is simply the
// one-owner, one-item special case of the same data shape.

function partyName(party) {
  return party ? party.businessName || party.name : '-';
}

function dateRangeFilter(field, req) {
  const filter = {};
  if (req.query.from || req.query.to) {
    filter[field] = {};
    if (req.query.from) filter[field].$gte = new Date(req.query.from);
    if (req.query.to) filter[field].$lte = new Date(req.query.to);
  }
  return filter;
}

// Every distinct SaleProposal an Invoice is linked to - duplicated from
// paymentAllocationController/combinedDispatchController's own identical
// helper rather than shared, so this reporting-only phase never risks
// touching any earlier phase's file (explicit scope rule).
function invoiceProposalIds(invoice) {
  const ids = new Set();
  if (invoice.saleProposal) ids.add(String(invoice.saleProposal));
  for (const id of invoice.saleProposals || []) ids.add(String(id));
  return [...ids];
}

// Resolves Invoice _ids for a given Buyer - needed because Payment,
// PaymentAllocation and CombinedDispatch all reach a Buyer only by way of
// their own Invoice reference, never directly.
async function invoiceIdsForBuyer(buyerId) {
  const invoices = await Invoice.find({ buyer: buyerId }).select('_id');
  return invoices.map((i) => i._id);
}

const FILTER_LABELS = {
  from: 'From', to: 'To', owner: 'Owner', buyer: 'Buyer', invoiceNumber: 'Invoice #', status: 'Status',
};

async function filterValue(key, value) {
  if (key === 'from' || key === 'to') return formatDateIST(value);
  if (key === 'owner') return partyName(await Customer.findById(value, 'name businessName'));
  if (key === 'buyer') return partyName(await Buyer.findById(value, 'name businessName'));
  return String(value);
}

// Single export dispatcher shared by every report below - PDF, Excel or
// plain JSON, all built from the exact same {columns, rows, totalsRow,
// summary} object, so the three can never disagree on a figure.
function resolveExportFormat(req) {
  const { format } = req.query;
  if (format === undefined) return null;
  if (format === 'pdf' || format === 'excel') return format;
  throw ApiError.badRequest('Unsupported export format. Use format=pdf or format=excel.');
}

async function sendReport(req, res, filterKeys, reportData) {
  const format = resolveExportFormat(req);
  if (!format) return null; // caller sends its own JSON response
  const filters = [];
  for (const key of filterKeys) {
    if (req.query[key] !== undefined && req.query[key] !== '') {
      filters.push({ label: FILTER_LABELS[key], value: await filterValue(key, req.query[key]) });
    }
  }
  const settings = await Settings.getSettings();
  const payload = { settings, filters, ...reportData };
  if (format === 'pdf') await generateTablePdf(res, payload);
  else await generateTableExcel(res, payload);
  return true;
}

const sum = (rows, pick) => Math.round(rows.reduce((s, r) => s + (pick(r) || 0), 0) * 100) / 100;

// 1. Master Sales Report - one row per Invoice (Combined or legacy),
// never per SaleProposal/line - this is the level at which "one sale
// event" and "one grandTotal" genuinely exist, so summing this report's
// own rows can never double-count a Combined Invoice's total across its
// several owners.
const masterSalesReport = asyncHandler(async (req, res) => {
  const filter = { type: 'Invoice', status: 'Active', ...dateRangeFilter('invoiceDate', req) };
  if (req.query.buyer) filter.buyer = req.query.buyer;
  if (req.query.invoiceNumber) filter.invoiceNumber = searchRegex(req.query.invoiceNumber);
  if (req.query.status) filter.paymentStatus = req.query.status;

  if (resolveExportFormat(req)) await assertPdfRowLimit(Invoice, filter);
  const invoices = await Invoice.find(filter).populate('buyer', 'buyerId name businessName').sort({ invoiceDate: -1 });
  const grandTotalSum = sum(invoices, (i) => i.grandTotal);
  // ownerCount is also computed below for the PDF/Excel rows - included here
  // too so the on-screen JSON can show the same Owners figure per invoice.
  const invoicesWithOwnerCount = invoices.map((i) => ({ ...i.toObject(), ownerCount: invoiceProposalIds(i).length }));
  const amountPaidSum = sum(invoices, (i) => i.amountPaid);

  const reportData = {
    title: 'Master Sales Report',
    filenameBase: 'master-sales-report',
    columns: [
      { key: 'invoiceNumber', label: 'Invoice #', minWidth: 85 },
      { key: 'date', label: 'Date', minWidth: 70 },
      { key: 'buyer', label: 'Buyer', weight: 2, minWidth: 90 },
      { key: 'ownerCount', label: 'Owners', minWidth: 50, align: 'right' },
      { key: 'grandTotal', label: 'Grand Total', weight: 1.2, minWidth: 80, align: 'right' },
      { key: 'amountPaid', label: 'Received', weight: 1.2, minWidth: 80, align: 'right' },
      { key: 'paymentStatus', label: 'Payment Status', minWidth: 75 },
    ],
    rows: invoices.map((i) => ({
      invoiceNumber: i.invoiceNumber,
      date: formatDateIST(i.invoiceDate),
      buyer: partyName(i.buyer),
      ownerCount: invoiceProposalIds(i).length,
      grandTotal: formatINR(i.grandTotal),
      amountPaid: formatINR(i.amountPaid),
      paymentStatus: i.paymentStatus,
    })),
    totalsRow: { invoiceNumber: 'Total', grandTotal: formatINR(grandTotalSum), amountPaid: formatINR(amountPaidSum) },
    summary: [{ label: 'Invoices', value: String(invoices.length) }, { label: 'Total Sales Value', value: formatINR(grandTotalSum) }],
  };

  if (await sendReport(req, res, ['from', 'to', 'buyer', 'invoiceNumber', 'status'], reportData)) return;
  res.json({ success: true, data: { invoices: invoicesWithOwnerCount, grandTotalSum, amountPaidSum } });
});

// 2. Owner-wise Sales Report - ITEM-level: one row per Item, with its
// Owner Proposal's number repeated across every item that shares one
// proposal (explicit requirement). Covers both a multi-item Owner-
// consolidated proposal (one row per items[] entry) and a legacy
// single-item proposal (one row, using its own top-level fields) -
// never double-counting, since each Item line appears exactly once
// regardless of which shape produced it.
const ownerWiseSalesReport = asyncHandler(async (req, res) => {
  const filter = { status: 'Converted', ...dateRangeFilter('createdAt', req) };
  if (req.query.owner) filter.owner = req.query.owner;
  if (req.query.buyer) filter.buyer = req.query.buyer;

  // Bug fix: unlike masterSalesReport/buyerPaymentReport, this report had
  // no assertPdfRowLimit safety cap on export, unlike every one of the 9
  // original reportController.js reports. The cap is on SaleProposal count
  // (a conservative proxy - the real exported row count, one per Item
  // line, is typically higher), same trade-off accepted elsewhere in this
  // file rather than leaving this export uncapped.
  if (resolveExportFormat(req)) await assertPdfRowLimit(SaleProposal, filter);
  const proposals = await SaleProposal.find(filter)
    .populate('owner', 'customerId name businessName')
    .populate('item', 'itemId name')
    .populate('items.item', 'itemId name')
    .populate('buyer', 'buyerId name businessName')
    .sort({ createdAt: -1 });

  const rows = [];
  for (const p of proposals) {
    const ownerLabel = p.owner ? partyName(p.owner) : '-';
    if (Array.isArray(p.items) && p.items.length > 0) {
      for (const entry of p.items) {
        const lineValue = Math.round((entry.proposedPrice * (entry.quantity || 1) - (entry.discountAmount || 0)) * 100) / 100;
        rows.push({ proposalNumber: p.proposalNumber, owner: ownerLabel, buyer: partyName(p.buyer), item: entry.item?.itemId || entry.item?.name || String(entry.item), quantity: entry.quantity, lineValue });
      }
    } else {
      const lineValue = Math.round((p.proposedPrice * (p.quantity || 1) - p.discountAmount) * 100) / 100;
      rows.push({ proposalNumber: p.proposalNumber, owner: ownerLabel, buyer: partyName(p.buyer), item: p.item?.itemId || '-', quantity: p.quantity || 1, lineValue });
    }
  }
  const totalValue = sum(rows, (r) => r.lineValue);

  const reportData = {
    title: 'Owner-wise Sales Report',
    filenameBase: 'owner-wise-sales-report',
    columns: [
      { key: 'proposalNumber', label: 'Proposal #', minWidth: 80 },
      { key: 'owner', label: 'Owner', weight: 1.5, minWidth: 85 },
      { key: 'buyer', label: 'Buyer', weight: 1.5, minWidth: 85 },
      { key: 'item', label: 'Item', minWidth: 60 },
      { key: 'quantity', label: 'Qty', minWidth: 45, align: 'right' },
      { key: 'lineValue', label: 'Value', weight: 1.2, minWidth: 75, align: 'right' },
    ],
    rows: rows.map((r) => ({ ...r, lineValue: formatINR(r.lineValue) })),
    totalsRow: { proposalNumber: 'Total', lineValue: formatINR(totalValue) },
    summary: [{ label: 'Item lines', value: String(rows.length) }, { label: 'Total Value', value: formatINR(totalValue) }],
  };

  if (await sendReport(req, res, ['from', 'to', 'owner', 'buyer'], reportData)) return;
  res.json({ success: true, data: { rows, totalValue } });
});

// 3. Buyer Payment Report - actual received Buyer payments only
// (direction 'Receivable', status 'Active') - never invoice value, never
// an allocation.
const buyerPaymentReport = asyncHandler(async (req, res) => {
  const filter = { direction: 'Receivable', status: 'Active', ...dateRangeFilter('date', req) };
  if (req.query.buyer) filter.invoice = { $in: await invoiceIdsForBuyer(req.query.buyer) };
  if (req.query.invoiceNumber) {
    const invoices = await Invoice.find({ invoiceNumber: searchRegex(req.query.invoiceNumber) }).select('_id');
    filter.invoice = { $in: invoices.map((i) => i._id) };
  }

  if (resolveExportFormat(req)) await assertPdfRowLimit(Payment, filter);
  const payments = await Payment.find(filter).populate('invoice', 'invoiceNumber buyer').sort({ date: -1 });
  const buyerIds = [...new Set(payments.map((p) => String(p.invoice?.buyer)).filter(Boolean))];
  const buyers = await Buyer.find({ _id: { $in: buyerIds } }).select('name businessName');
  const buyerById = Object.fromEntries(buyers.map((b) => [String(b._id), b]));
  const totalReceived = sum(payments, (p) => p.amount);

  const reportData = {
    title: 'Buyer Payment Report',
    filenameBase: 'buyer-payment-report',
    columns: [
      { key: 'date', label: 'Date', minWidth: 70 },
      { key: 'invoiceNumber', label: 'Invoice #', minWidth: 85 },
      { key: 'buyer', label: 'Buyer', weight: 2, minWidth: 90 },
      { key: 'amount', label: 'Amount', weight: 1.2, minWidth: 75, align: 'right' },
      { key: 'mode', label: 'Mode', minWidth: 70 },
      { key: 'reference', label: 'Reference', weight: 1.3, minWidth: 80 },
    ],
    rows: payments.map((p) => ({
      date: formatDateIST(p.date),
      invoiceNumber: p.invoice?.invoiceNumber || '-',
      buyer: partyName(buyerById[String(p.invoice?.buyer)]),
      amount: formatINR(p.amount),
      mode: p.mode,
      reference: p.referenceNumber || '-',
    })),
    totalsRow: { date: 'Total', amount: formatINR(totalReceived) },
    summary: [{ label: 'Payments', value: String(payments.length) }, { label: 'Total Received', value: formatINR(totalReceived) }],
  };

  if (await sendReport(req, res, ['from', 'to', 'buyer', 'invoiceNumber'], reportData)) return;
  res.json({ success: true, data: { payments, totalReceived } });
});

// 4. Payment Allocation Report - how received Buyer money has actually
// been earmarked to each Owner - Active allocations only, never a
// Superseded one (which no longer counts toward any balance).
const paymentAllocationReport = asyncHandler(async (req, res) => {
  const filter = { status: 'Active', ...dateRangeFilter('createdAt', req) };
  if (req.query.owner) filter.owner = req.query.owner;
  if (req.query.buyer) filter.invoice = { $in: await invoiceIdsForBuyer(req.query.buyer) };

  // Bug fix: missing assertPdfRowLimit safety cap on export - see the same
  // fix's comment on ownerWiseSalesReport above.
  if (resolveExportFormat(req)) await assertPdfRowLimit(PaymentAllocation, filter);
  const allocations = await PaymentAllocation.find(filter)
    .populate('invoice', 'invoiceNumber buyer')
    .populate('saleProposal', 'proposalNumber')
    .populate('owner', 'customerId name businessName')
    .sort({ createdAt: -1 });
  const buyerIds = [...new Set(allocations.map((a) => String(a.invoice?.buyer)).filter(Boolean))];
  const buyers = await Buyer.find({ _id: { $in: buyerIds } }).select('name businessName');
  const buyerById = Object.fromEntries(buyers.map((b) => [String(b._id), b]));
  const totalAllocated = sum(allocations, (a) => a.amount);

  const reportData = {
    title: 'Payment Allocation Report',
    filenameBase: 'payment-allocation-report',
    columns: [
      { key: 'invoiceNumber', label: 'Invoice #', minWidth: 85 },
      { key: 'buyer', label: 'Buyer', weight: 1.5, minWidth: 85 },
      { key: 'proposalNumber', label: 'Proposal #', minWidth: 80 },
      { key: 'owner', label: 'Owner', weight: 1.5, minWidth: 85 },
      { key: 'amount', label: 'Allocated', weight: 1.2, minWidth: 75, align: 'right' },
    ],
    rows: allocations.map((a) => ({
      invoiceNumber: a.invoice?.invoiceNumber || '-',
      buyer: partyName(buyerById[String(a.invoice?.buyer)]),
      proposalNumber: a.saleProposal?.proposalNumber || '-',
      owner: partyName(a.owner),
      amount: formatINR(a.amount),
    })),
    totalsRow: { invoiceNumber: 'Total', amount: formatINR(totalAllocated) },
    summary: [{ label: 'Allocations', value: String(allocations.length) }, { label: 'Total Allocated', value: formatINR(totalAllocated) }],
  };

  if (await sendReport(req, res, ['from', 'to', 'owner', 'buyer'], reportData)) return;
  res.json({ success: true, data: { allocations, totalAllocated } });
});

// 5. Owner Commission Report - the commission SNAPSHOT already saved on
// each Settlement at creation time (never recomputed here) - a later
// rate change can never alter a figure this report shows.
const ownerCommissionReport = asyncHandler(async (req, res) => {
  const filter = { status: { $ne: 'Reversed' }, ...dateRangeFilter('createdAt', req) };
  if (req.query.owner) filter.owner = req.query.owner;

  // Bug fix: missing assertPdfRowLimit safety cap on export - see the same
  // fix's comment on ownerWiseSalesReport above.
  if (resolveExportFormat(req)) await assertPdfRowLimit(Settlement, filter);
  const settlements = await Settlement.find(filter).populate('owner', 'customerId name businessName').populate('saleProposal', 'proposalNumber').sort({ createdAt: -1 });
  const totalCommission = sum(settlements, (s) => s.commissionAmount);

  const reportData = {
    title: 'Owner Commission Report',
    filenameBase: 'owner-commission-report',
    columns: [
      { key: 'proposalNumber', label: 'Proposal #', minWidth: 80 },
      { key: 'owner', label: 'Owner', weight: 2, minWidth: 90 },
      { key: 'salePrice', label: 'Sale Price', weight: 1.2, minWidth: 80, align: 'right' },
      { key: 'commissionType', label: 'Type', minWidth: 55 },
      { key: 'commissionRate', label: 'Rate', minWidth: 50, align: 'right' },
      { key: 'commissionAmount', label: 'Commission', weight: 1.2, minWidth: 80, align: 'right' },
    ],
    rows: settlements.map((s) => ({
      proposalNumber: s.saleProposal?.proposalNumber || '-',
      owner: partyName(s.owner),
      salePrice: formatINR(s.salePrice),
      commissionType: s.commissionType,
      commissionRate: s.commissionType === 'percent' ? `${s.commissionRate}%` : formatINR(s.commissionRate),
      commissionAmount: formatINR(s.commissionAmount),
    })),
    totalsRow: { proposalNumber: 'Total', commissionAmount: formatINR(totalCommission) },
    summary: [{ label: 'Settlements', value: String(settlements.length) }, { label: 'Total Commission', value: formatINR(totalCommission) }],
  };

  if (await sendReport(req, res, ['from', 'to', 'owner'], reportData)) return;
  res.json({ success: true, data: { settlements, totalCommission } });
});

// 6. Owner Settlement Report - actual payout status (amountSettled,
// remaining) rather than commission detail - the complement to #5.
const ownerSettlementReport = asyncHandler(async (req, res) => {
  const filter = { ...dateRangeFilter('createdAt', req) };
  if (req.query.owner) filter.owner = req.query.owner;
  if (req.query.status) filter.status = req.query.status;

  // Bug fix: missing assertPdfRowLimit safety cap on export - see the same
  // fix's comment on ownerWiseSalesReport above.
  if (resolveExportFormat(req)) await assertPdfRowLimit(Settlement, filter);
  const settlements = await Settlement.find(filter).populate('owner', 'customerId name businessName').populate('saleProposal', 'proposalNumber').sort({ createdAt: -1 });
  const activeSettlements = settlements.filter((s) => s.status !== 'Reversed');
  const totalOwnerPayable = sum(activeSettlements, (s) => s.ownerPayable);
  const totalSettled = sum(activeSettlements, (s) => s.amountSettled);
  const totalPending = Math.round((totalOwnerPayable - totalSettled) * 100) / 100;

  const reportData = {
    title: 'Owner Settlement Report',
    filenameBase: 'owner-settlement-report',
    columns: [
      { key: 'proposalNumber', label: 'Proposal #', minWidth: 80 },
      { key: 'owner', label: 'Owner', weight: 2, minWidth: 90 },
      { key: 'ownerPayable', label: 'Payable', weight: 1.2, minWidth: 75, align: 'right' },
      { key: 'amountSettled', label: 'Settled', weight: 1.2, minWidth: 75, align: 'right' },
      { key: 'remaining', label: 'Remaining', weight: 1.2, minWidth: 75, align: 'right' },
      { key: 'status', label: 'Status', minWidth: 75 },
    ],
    rows: settlements.map((s) => ({
      proposalNumber: s.saleProposal?.proposalNumber || '-',
      owner: partyName(s.owner),
      ownerPayable: formatINR(s.ownerPayable),
      amountSettled: formatINR(s.amountSettled),
      remaining: formatINR(Math.round((s.ownerPayable - s.amountSettled) * 100) / 100),
      status: s.status,
    })),
    totalsRow: { proposalNumber: 'Total', ownerPayable: formatINR(totalOwnerPayable), amountSettled: formatINR(totalSettled), remaining: formatINR(totalPending) },
    summary: [
      { label: 'Total Owner Payable', value: formatINR(totalOwnerPayable) },
      { label: 'Total Settled', value: formatINR(totalSettled) },
      { label: 'Pending Settlement', value: formatINR(totalPending) },
    ],
  };

  if (await sendReport(req, res, ['from', 'to', 'owner', 'status'], reportData)) return;
  res.json({ success: true, data: { settlements, totalOwnerPayable, totalSettled, totalPending } });
});

// 7. Combined Dispatch Report.
const combinedDispatchReport = asyncHandler(async (req, res) => {
  const filter = { ...dateRangeFilter('createdAt', req) };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.buyer) filter.buyer = req.query.buyer;

  // Bug fix: missing assertPdfRowLimit safety cap on export - see the same
  // fix's comment on ownerWiseSalesReport above.
  if (resolveExportFormat(req)) await assertPdfRowLimit(CombinedDispatch, filter);
  const dispatches = await CombinedDispatch.find(filter).populate('buyer', 'buyerId name businessName').populate('invoice', 'invoiceNumber').sort({ createdAt: -1 });

  const reportData = {
    title: 'Combined Dispatch Report',
    filenameBase: 'combined-dispatch-report',
    columns: [
      { key: 'dispatchNumber', label: 'Dispatch #', minWidth: 85 },
      { key: 'invoiceNumber', label: 'Invoice #', minWidth: 85 },
      { key: 'buyer', label: 'Buyer', weight: 2, minWidth: 90 },
      { key: 'itemCount', label: 'Items', minWidth: 50, align: 'right' },
      { key: 'status', label: 'Status', minWidth: 70 },
      { key: 'scheduledDate', label: 'Scheduled', minWidth: 70 },
      { key: 'deliveredDate', label: 'Delivered', minWidth: 70 },
    ],
    rows: dispatches.map((d) => ({
      dispatchNumber: d.dispatchNumber,
      invoiceNumber: d.invoice?.invoiceNumber || '-',
      buyer: partyName(d.buyer),
      itemCount: (d.dispatches || []).length,
      status: d.status,
      scheduledDate: d.scheduledDate ? formatDateIST(d.scheduledDate) : '-',
      deliveredDate: d.deliveredDate ? formatDateIST(d.deliveredDate) : '-',
    })),
    summary: [{ label: 'Combined Dispatches', value: String(dispatches.length) }],
  };

  if (await sendReport(req, res, ['from', 'to', 'buyer', 'status'], reportData)) return;
  // Send the same itemCount-enriched shape the PDF/Excel export uses, so the
  // on-screen JSON can never disagree with the exported report for this data.
  res.json({ success: true, data: dispatches.map((d, i) => ({ ...d.toObject(), itemCount: reportData.rows[i].itemCount })) });
});

// 8. Net Commission Income Report (approved business rule; previously
// labeled "HR Mart Income" - renamed, formula unchanged):
// Net Commission Income = Total Owner Commission
// (Settlement.commissionAmount, non-Reversed) MINUS Total Sales Agent
// Commission (AgentCommission.commissionAmount, non-Reversed). Both are
// existing, already-snapshotted figures - nothing here is recomputed from
// a current rate. This figure is commission income/cost only: it
// deliberately excludes operating expenses, taxes and every other
// business cost, and must never be labeled or treated as Net Profit or
// total business profit. Buyer Payments and Owner Settlements remain
// entirely separate figures, untouched by this report.
const hrMartIncomeReport = asyncHandler(async (req, res) => {
  const dateFilter = dateRangeFilter('createdAt', req);
  const settlementFilter = { status: { $ne: 'Reversed' }, ...dateFilter };
  // Bug fix: missing assertPdfRowLimit safety cap on export - see the same
  // fix's comment on ownerWiseSalesReport above. The real exported row
  // count here is one per distinct Owner (typically far smaller than the
  // Settlement count checked here), so this is a deliberately conservative
  // cap, not an exact one - consistent with the same trade-off already
  // accepted elsewhere in this file.
  if (resolveExportFormat(req)) await assertPdfRowLimit(Settlement, settlementFilter);
  const settlements = await Settlement.find(settlementFilter).populate('owner', 'customerId name businessName');
  const commissions = await AgentCommission.find({ status: { $ne: 'Reversed' }, ...dateFilter });

  const totalOwnerCommission = sum(settlements, (s) => s.commissionAmount);
  const totalAgentCommission = sum(commissions, (c) => c.commissionAmount);
  const netIncome = Math.round((totalOwnerCommission - totalAgentCommission) * 100) / 100;

  const byOwner = new Map();
  for (const s of settlements) {
    const key = s.owner ? String(s.owner._id) : 'unknown';
    if (!byOwner.has(key)) byOwner.set(key, { owner: s.owner, total: 0 });
    byOwner.get(key).total = Math.round((byOwner.get(key).total + s.commissionAmount) * 100) / 100;
  }
  const rows = [...byOwner.values()];

  const reportData = {
    title: 'Net Commission Income Report',
    filenameBase: 'net-commission-income-report',
    columns: [
      { key: 'owner', label: 'Owner', weight: 2, minWidth: 90 },
      { key: 'ownerCommission', label: 'Owner Commission Earned', weight: 1.5, minWidth: 90, align: 'right' },
    ],
    rows: rows.map((r) => ({ owner: partyName(r.owner), ownerCommission: formatINR(r.total) })),
    totalsRow: { owner: 'Total', ownerCommission: formatINR(totalOwnerCommission) },
    summary: [
      { label: 'Total Owner Commission (Income)', value: formatINR(totalOwnerCommission) },
      { label: 'Total Sales Agent Commission (Cost)', value: formatINR(totalAgentCommission) },
      { label: 'Net Commission Income', value: formatINR(netIncome) },
    ],
  };

  if (await sendReport(req, res, ['from', 'to'], reportData)) return;
  res.json({ success: true, data: { totalOwnerCommission, totalAgentCommission, netIncome, byOwner: rows } });
});

module.exports = {
  masterSalesReport,
  ownerWiseSalesReport,
  buyerPaymentReport,
  paymentAllocationReport,
  ownerCommissionReport,
  ownerSettlementReport,
  combinedDispatchReport,
  hrMartIncomeReport,
};
