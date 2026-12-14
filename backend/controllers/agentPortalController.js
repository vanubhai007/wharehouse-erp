const SalesAgent = require('../models/SalesAgent');
const Item = require('../models/Item');
const Customer = require('../models/Customer');
const Buyer = require('../models/Buyer');
const Invoice = require('../models/Invoice');
const AgentCommission = require('../models/AgentCommission');
const AgentCommissionRecovery = require('../models/AgentCommissionRecovery');
const SalesInquiry = require('../models/SalesInquiry');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { getPagination, buildPaginatedResult } = require('../utils/paginate');
const { generateInvoicePdf } = require('../services/pdfService');
const { recordAudit } = require('../utils/audit');

// Items in any of these statuses have actually been sold (per the existing
// ITEM_STATUS_TRANSITIONS state machine - Sold is reached from Approved at
// invoice time, and the item only ever moves forward from there).
const SOLD_STATUSES = ['Sold', 'Dispatch Pending', 'Dispatched', 'Closed'];

// Resolves the calling user's own SalesAgent record. This is the ONLY way
// any agent-portal endpoint identifies "which agent" - never a client-
// supplied id, anywhere in this file. A Sales-Agent-role user with no
// linked record would mean the account was created outside
// salesAgentController.createAgent (which always creates both together) -
// treated as a hard error rather than silently returning someone else's data.
async function requireOwnAgent(req) {
  const agent = await SalesAgent.findOne({ user: req.user._id });
  if (!agent) throw ApiError.notFound('No Sales Agent profile is linked to this account.');
  return agent;
}

// Everything a Sales Agent is allowed to see about themselves in one call:
// profile, their own customers, their own assigned/sold items, goods-value
// totals, and earnings. Every query below is filtered by `agent._id`
// resolved above - never by anything the client sent.
const getDashboard = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);

  const items = await Item.find({ salesAgent: agent._id, isArchived: false })
    .populate('owner', 'customerId name businessName')
    .select('itemId name status purchaseCost estimatedResaleValue owner');

  const soldItems = items.filter((i) => SOLD_STATUSES.includes(i.status));

  const customersSeen = new Map();
  for (const item of items) {
    if (item.owner) customersSeen.set(String(item.owner._id), item.owner);
  }

  const valueOf = (i) => (i.estimatedResaleValue != null ? i.estimatedResaleValue : i.purchaseCost) || 0;
  const totalAssignedGoodsValue = Math.round(items.reduce((sum, i) => sum + valueOf(i), 0) * 100) / 100;

  const commissions = await AgentCommission.find({ agent: agent._id });
  const totalSoldGoodsValue = Math.round(commissions.reduce((sum, c) => sum + c.goodsValue, 0) * 100) / 100;
  const pendingEarnings = Math.round(commissions.filter((c) => c.status === 'Pending').reduce((sum, c) => sum + c.commissionAmount, 0) * 100) / 100;
  const paidEarnings = Math.round(commissions.filter((c) => c.status === 'Paid').reduce((sum, c) => sum + c.commissionAmount, 0) * 100) / 100;
  // Phase C-1 additive: Reversed is already in the same `commissions` list
  // fetched above, so this is a free aggregate - no extra query.
  const reversedEarnings = Math.round(commissions.filter((c) => c.status === 'Reversed').reduce((sum, c) => sum + c.commissionAmount, 0) * 100) / 100;

  // Phase C-1 additive: sum of what's still owed back on this agent's own
  // recovery cases (Outstanding/PartiallyRecovered only - Cancelled and
  // WrittenOff carry no real outstanding amount, FullyRecovered is 0 by
  // definition). Mirrors AgentCommissionRecoveryList.jsx's own totals calc,
  // just server-side here since the dashboard has no client-side list to
  // derive it from.
  const recoveries = await AgentCommissionRecovery.find({ agent: agent._id, status: { $in: ['Outstanding', 'PartiallyRecovered'] } });
  const outstandingRecoveryAmount = Math.round(recoveries.reduce((sum, r) => sum + (r.recoveryAmountDue - r.recoveredAmount), 0) * 100) / 100;

  const settings = await Settings.getSettings();

  res.json({
    success: true,
    data: {
      // phone/email added (Phase C-1) for the Agent Portal's own Profile
      // page - both already existed on SalesAgent but were never returned
      // by this endpoint before.
      agent: { agentId: agent.agentId, name: agent.name, phone: agent.phone || '', email: agent.email || '', commissionPercent: agent.commissionPercent },
      customers: [...customersSeen.values()],
      assignedItems: items.map((i) => ({ itemId: i.itemId, name: i.name, status: i.status, owner: i.owner, value: valueOf(i) })),
      soldItems: soldItems.map((i) => ({ itemId: i.itemId, name: i.name, status: i.status, owner: i.owner, value: valueOf(i) })),
      totalAssignedGoodsValue,
      totalSoldGoodsValue,
      // "Pending" and "expected" earnings are the same figure in this
      // model (commission already calculated, not yet paid) - both keys
      // are returned so the frontend can label either term.
      pendingEarnings,
      expectedEarnings: pendingEarnings,
      paidEarnings,
      reversedEarnings,
      outstandingRecoveryAmount,
      totalCommissionAmount: Math.round((pendingEarnings + paidEarnings) * 100) / 100,
      customerSupportPhone: settings.customerSupportPhone || '',
    },
  });
});

// Full commission history for this agent only, paginated.
const listMyCommissions = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const { page, limit, skip } = getPagination(req.query);
  const filter = { agent: agent._id };
  if (req.query.status) filter.status = req.query.status;
  // Phase C-1 additive: date-range filter on top of the existing status
  // filter, so My Commission can filter server-side instead of only within
  // whatever page is currently loaded.
  if (req.query.from || req.query.to) {
    filter.createdAt = {};
    if (req.query.from) filter.createdAt.$gte = new Date(req.query.from);
    if (req.query.to) {
      const to = new Date(req.query.to);
      to.setHours(23, 59, 59, 999);
      filter.createdAt.$lte = to;
    }
  }

  const [items, total] = await Promise.all([
    AgentCommission.find(filter)
      .populate('item', 'itemId name')
      .populate('invoice', 'invoiceNumber')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    AgentCommission.countDocuments(filter),
  ]);
  res.json({ success: true, ...buildPaginatedResult(items, total, page, limit) });
});

// ---------------------------------------------------------------------
// Phase C-2, Stage 1: My Owners / My Buyers / My Sales / My Invoices /
// My Performance. All nine endpoints below resolve the agent exclusively
// via requireOwnAgent(req) - never a client-supplied id - and every
// detail/PDF endpoint verifies ownership before returning any field of
// the target record. No schema change, no new index, no change to the
// commission/reversal/void business logic itself anywhere in this block.
// ---------------------------------------------------------------------

const valueOfItem = (i) => (i.estimatedResaleValue != null ? i.estimatedResaleValue : i.purchaseCost) || 0;

// Verified attribution chain (Phase C-2 blueprint): AgentCommission.agent
// -> AgentCommission.invoice -> Invoice.buyer. This is the one place that
// shape is populated, reused by Buyers/Sales/Invoices/Performance below
// instead of four separate ad-hoc populate chains.
function populateOwnCommissionQuery(query) {
  return query.populate('item', 'itemId name quantity mrp hrMartPrice').populate({
    path: 'invoice',
    select: 'invoiceNumber invoiceDate grandTotal status buyer',
    populate: { path: 'buyer', select: 'buyerId name businessName phone email' },
  });
}

// "Qualifying" = attributed to this agent via a real AgentCommission AND
// the linked invoice is Active (approved Decision 1/2 definition, used
// consistently across Buyers/Sales/Invoices/Performance).
function isQualifying(commission) {
  return !!commission.invoice && commission.invoice.status === 'Active';
}

// MODULE 1 - MY OWNERS
const listMyOwners = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const items = await Item.find({ salesAgent: agent._id, isArchived: false })
    .populate('owner', 'customerId name businessName phone email')
    .select('itemId status purchaseCost estimatedResaleValue owner');

  const bucket = new Map();
  for (const item of items) {
    if (!item.owner) continue;
    const key = String(item.owner._id);
    if (!bucket.has(key)) {
      bucket.set(key, { owner: item.owner, assignedItemCount: 0, assignedGoodsValue: 0, soldItemCount: 0 });
    }
    const entry = bucket.get(key);
    entry.assignedItemCount += 1;
    entry.assignedGoodsValue = Math.round((entry.assignedGoodsValue + valueOfItem(item)) * 100) / 100;
    if (SOLD_STATUSES.includes(item.status)) entry.soldItemCount += 1;
  }
  res.json({ success: true, data: [...bucket.values()] });
});

const getMyOwner = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  // Ownership check BEFORE any Owner field is read - a 404 here never
  // reveals whether the id exists at all, only that it isn't this agent's.
  const owned = await Item.exists({ salesAgent: agent._id, owner: req.params.ownerId });
  if (!owned) throw ApiError.notFound('Owner not found');

  const owner = await Customer.findById(req.params.ownerId).select('customerId name businessName phone email address customerType');
  if (!owner) throw ApiError.notFound('Owner not found');

  const items = await Item.find({ salesAgent: agent._id, owner: req.params.ownerId, isArchived: false })
    .select('itemId name quantity mrp hrMartPrice status purchaseCost estimatedResaleValue');

  // Cross-referenced only against this agent's own commissions - never an
  // unscoped AgentCommission query.
  const commissions = await AgentCommission.find({ agent: agent._id, item: { $in: items.map((i) => i._id) } }).select('item status');
  const commissionByItem = new Map(commissions.map((c) => [String(c.item), c.status]));

  const itemRows = items.map((i) => ({
    itemId: i.itemId,
    name: i.name,
    quantity: i.quantity,
    mrp: i.mrp,
    hrMartPrice: i.hrMartPrice,
    status: i.status,
    value: valueOfItem(i),
    commissionStatus: commissionByItem.get(String(i._id)) || null,
  }));
  const assignedGoodsValue = Math.round(itemRows.reduce((sum, i) => sum + i.value, 0) * 100) / 100;

  res.json({ success: true, data: { owner, items: itemRows, assignedGoodsValue } });
});

// MODULE 2 - MY BUYERS
const listMyBuyers = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const commissions = await populateOwnCommissionQuery(AgentCommission.find({ agent: agent._id }));

  const bucket = new Map();
  for (const c of commissions) {
    const buyer = c.invoice?.buyer;
    if (!buyer) continue;
    const key = String(buyer._id);
    if (!bucket.has(key)) {
      bucket.set(key, {
        buyer,
        linkedInvoiceCount: 0,
        qualifyingInvoiceCount: 0,
        purchaseTotal: 0,
        mostRecentActivePurchaseDate: null,
        isCompletedBuyer: false,
      });
    }
    const entry = bucket.get(key);
    entry.linkedInvoiceCount += 1;
    if (isQualifying(c)) {
      entry.qualifyingInvoiceCount += 1;
      entry.purchaseTotal = Math.round((entry.purchaseTotal + c.invoice.grandTotal) * 100) / 100;
      entry.isCompletedBuyer = true;
      if (!entry.mostRecentActivePurchaseDate || c.invoice.invoiceDate > entry.mostRecentActivePurchaseDate) {
        entry.mostRecentActivePurchaseDate = c.invoice.invoiceDate;
      }
    }
  }
  res.json({ success: true, data: [...bucket.values()] });
});

const getMyBuyer = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const commissions = await populateOwnCommissionQuery(AgentCommission.find({ agent: agent._id }));
  // Ownership check includes historical Void/Cancelled invoices, per the
  // approved rule - a void-only buyer linked to this agent still opens.
  const linked = commissions.filter((c) => c.invoice?.buyer && String(c.invoice.buyer._id) === req.params.buyerId);
  if (linked.length === 0) throw ApiError.notFound('Buyer not found');

  const buyer = await Buyer.findById(req.params.buyerId).select('buyerId name businessName phone email address gstin');
  if (!buyer) throw ApiError.notFound('Buyer not found');

  const invoices = linked
    .map((c) => ({
      invoiceNumber: c.invoice.invoiceNumber,
      invoiceDate: c.invoice.invoiceDate,
      grandTotal: c.invoice.grandTotal,
      status: c.invoice.status,
      item: c.item,
      commissionAmount: c.commissionAmount,
      commissionStatus: c.status,
    }))
    .sort((a, b) => new Date(b.invoiceDate) - new Date(a.invoiceDate));

  const activeInvoices = invoices.filter((i) => i.status === 'Active');
  const purchaseTotal = Math.round(activeInvoices.reduce((sum, i) => sum + i.grandTotal, 0) * 100) / 100;

  res.json({ success: true, data: { buyer, invoices, purchaseTotal, isCompletedBuyer: activeInvoices.length > 0 } });
});

// MODULE 3 - MY SALES
// Status/date filters run as a real Mongo query on AgentCommission's own
// fields (same semantics as listMyCommissions above). Search spans two
// different populated collections (item, invoice), which find() can't
// filter directly - so it's applied in-memory after populate, and
// pagination is then computed over the searched result rather than via a
// second DB count. Documented in the Stage 1 report rather than adding an
// aggregation pipeline, which would be a larger change than this scope
// approved.
const listMySales = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const filter = { agent: agent._id };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.from || req.query.to) {
    filter.createdAt = {};
    if (req.query.from) filter.createdAt.$gte = new Date(req.query.from);
    if (req.query.to) {
      const to = new Date(req.query.to);
      to.setHours(23, 59, 59, 999);
      filter.createdAt.$lte = to;
    }
  }

  const all = await populateOwnCommissionQuery(AgentCommission.find(filter)).sort({ createdAt: -1 });

  const q = (req.query.search || '').trim().toLowerCase();
  const searched = q
    ? all.filter((c) => [c.item?.itemId, c.item?.name, c.invoice?.invoiceNumber].some((v) => v && v.toLowerCase().includes(q)))
    : all;

  const { page, limit, skip } = getPagination(req.query);
  const pageRows = searched.slice(skip, skip + limit).map((c) => ({
    _id: c._id,
    item: c.item,
    goodsValue: c.goodsValue,
    invoiceAmount: c.invoice?.grandTotal ?? null,
    commissionAmount: c.commissionAmount,
    commissionPercent: c.commissionPercent,
    buyer: c.invoice?.buyer || null,
    invoiceNumber: c.invoice?.invoiceNumber || null,
    invoiceDate: c.invoice?.invoiceDate || null,
    invoiceStatus: c.invoice?.status || null,
    commissionStatus: c.status,
  }));

  res.json({ success: true, ...buildPaginatedResult(pageRows, searched.length, page, limit) });
});

// MODULE 4 - MY INVOICES
// Status/date/search here all target the populated Invoice's own fields
// (invoice status, invoiceDate), which - same reasoning as My Sales above -
// can't be filtered inside AgentCommission.find() itself, so filtering,
// sorting and pagination are all done in-memory over this agent's own
// (small, bounded) commission set.
const listMyInvoices = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const commissions = await populateOwnCommissionQuery(AgentCommission.find({ agent: agent._id }));

  let rows = commissions
    .filter((c) => c.invoice)
    .map((c) => ({
      invoiceId: c.invoice._id,
      invoiceNumber: c.invoice.invoiceNumber,
      buyer: c.invoice.buyer,
      invoiceDate: c.invoice.invoiceDate,
      grandTotal: c.invoice.grandTotal,
      invoiceStatus: c.invoice.status,
      commissionStatus: c.status,
    }));

  if (req.query.status) rows = rows.filter((r) => r.invoiceStatus === req.query.status);
  if (req.query.from) {
    const from = new Date(req.query.from);
    rows = rows.filter((r) => new Date(r.invoiceDate) >= from);
  }
  if (req.query.to) {
    const to = new Date(req.query.to);
    to.setHours(23, 59, 59, 999);
    rows = rows.filter((r) => new Date(r.invoiceDate) <= to);
  }
  const q = (req.query.search || '').trim().toLowerCase();
  if (q) rows = rows.filter((r) => [r.invoiceNumber, r.buyer?.name, r.buyer?.businessName].some((v) => v && v.toLowerCase().includes(q)));

  rows.sort((a, b) => new Date(b.invoiceDate) - new Date(a.invoiceDate));

  const { page, limit, skip } = getPagination(req.query);
  const pageRows = rows.slice(skip, skip + limit);

  res.json({ success: true, ...buildPaginatedResult(pageRows, rows.length, page, limit) });
});

// Stage 2 review fix: item/buyer populate is deliberately field-restricted
// here (unlike invoiceController.downloadPdf's own unrestricted populate,
// which this intentionally does NOT copy) - an unrestricted populate would
// leak Item.purchaseCost/estimatedResaleValue (internal cost/margin data)
// and Buyer.advanceBalance (a buyer's global credit balance, not scoped to
// this agent's own sales) to the Sales Agent, inconsistent with every
// other Stage 1 endpoint's deliberately minimal field selection.
const MY_INVOICE_ITEM_FIELDS = 'itemId name sku category quantity mrp hrMartPrice';
const MY_INVOICE_BUYER_FIELDS = 'buyerId name businessName phone email address gstin';

const getMyInvoice = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const owned = await AgentCommission.exists({ agent: agent._id, invoice: req.params.id });
  if (!owned) throw ApiError.notFound('Invoice not found');

  const invoice = await Invoice.findById(req.params.id).populate('item', MY_INVOICE_ITEM_FIELDS).populate('buyer', MY_INVOICE_BUYER_FIELDS);
  if (!invoice) throw ApiError.notFound('Invoice not found');

  const commission = await AgentCommission.findOne({ agent: agent._id, invoice: req.params.id }).select('status commissionAmount commissionPercent goodsValue');

  res.json({ success: true, data: { invoice, commission } });
});

// Reuses the existing generateInvoicePdf function (backend/services/pdfService.js)
// exactly as invoiceController.downloadPdf does - no PDF-building logic is
// duplicated here. Ownership is verified before Invoice.findById runs, so
// a non-owned invoice never reaches PDF generation at all.
const getMyInvoicePdf = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const owned = await AgentCommission.exists({ agent: agent._id, invoice: req.params.id });
  if (!owned) throw ApiError.notFound('Invoice not found');

  // generateInvoicePdf renders only invoice.buyerSnapshot and
  // invoice.lineItems (both already embedded on the invoice document) -
  // never the populated item/buyer sub-documents - so this field
  // restriction has no effect on the rendered PDF, confirmed by reading
  // services/pdfService.js.
  const invoice = await Invoice.findById(req.params.id).populate('item', MY_INVOICE_ITEM_FIELDS).populate('buyer', MY_INVOICE_BUYER_FIELDS);
  if (!invoice) throw ApiError.notFound('Invoice not found');
  const settings = await Settings.getSettings();
  generateInvoicePdf(res, invoice, settings);
});

// MODULE 5 - MY PERFORMANCE
const getMyPerformance = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const commissions = await populateOwnCommissionQuery(AgentCommission.find({ agent: agent._id }));

  const from = req.query.from ? new Date(req.query.from) : null;
  let to = req.query.to ? new Date(req.query.to) : null;
  if (to) to.setHours(23, 59, 59, 999);
  const inRange = (date) => (!from || date >= from) && (!to || date <= to);

  const withInvoice = commissions.filter((c) => c.invoice);
  const active = withInvoice.filter(isQualifying);
  const activeInRange = active.filter((c) => inRange(new Date(c.invoice.invoiceDate)));
  const commissionsInRange = withInvoice.filter((c) => inRange(new Date(c.createdAt)));

  // Total Buyers / New Buyers This Month always look at this agent's FULL
  // history of qualifying invoices to find each buyer's true earliest one,
  // regardless of the optional from/to display window - per the approved
  // "first_active_invoice" definition.
  const buyerFirstActive = new Map();
  for (const c of active) {
    const buyerId = String(c.invoice.buyer?._id || '');
    if (!buyerId) continue;
    const date = new Date(c.invoice.invoiceDate);
    if (!buyerFirstActive.has(buyerId) || date < buyerFirstActive.get(buyerId)) {
      buyerFirstActive.set(buyerId, date);
    }
  }
  const totalBuyers = buyerFirstActive.size;

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  const newBuyersThisMonth = [...buyerFirstActive.values()].filter((d) => d >= monthStart && d <= monthEnd).length;

  const salesTrendMap = new Map();
  for (const c of activeInRange) {
    const key = new Date(c.invoice.invoiceDate).toISOString().slice(0, 7);
    salesTrendMap.set(key, (salesTrendMap.get(key) || 0) + 1);
  }
  const commissionTrendMap = new Map();
  for (const c of commissionsInRange) {
    const key = new Date(c.createdAt).toISOString().slice(0, 7);
    if (!commissionTrendMap.has(key)) commissionTrendMap.set(key, { pending: 0, paid: 0, reversed: 0 });
    const bucket = commissionTrendMap.get(key);
    if (c.status === 'Pending') bucket.pending = Math.round((bucket.pending + c.commissionAmount) * 100) / 100;
    if (c.status === 'Paid') bucket.paid = Math.round((bucket.paid + c.commissionAmount) * 100) / 100;
    if (c.status === 'Reversed') bucket.reversed = Math.round((bucket.reversed + c.commissionAmount) * 100) / 100;
  }

  const purchaseTotal = Math.round(activeInRange.reduce((sum, c) => sum + c.invoice.grandTotal, 0) * 100) / 100;
  const averageInvoiceValue = activeInRange.length > 0 ? Math.round((purchaseTotal / activeInRange.length) * 100) / 100 : 0;

  const sumCommission = (status) => Math.round(commissionsInRange.filter((c) => c.status === status).reduce((sum, c) => sum + c.commissionAmount, 0) * 100) / 100;

  res.json({
    success: true,
    data: {
      totalBuyers,
      newBuyersThisMonth,
      qualifyingSalesCount: activeInRange.length,
      totalInvoices: withInvoice.length,
      averageInvoiceValue,
      purchaseTotal,
      pendingCommission: sumCommission('Pending'),
      paidCommission: sumCommission('Paid'),
      reversedCommission: sumCommission('Reversed'),
      salesTrend: [...salesTrendMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count })),
      commissionTrend: [...commissionTrendMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v })),
    },
  });
});

// ---------------------------------------------------------------------
// Lead-to-Stock Availability Alert feature, Phase E: a Sales Agent's own
// view of leads attributed to them (SalesInquiry.salesAgent), reusing the
// exact same requireOwnAgent-only resolution and ownership-check-before-
// mutation pattern as every other module above. Never reachable by a
// Sales Agent through the generic /api/sales-inquiries routes - those are
// blocked entirely for this role (see middleware/auth.js
// SALES_AGENT_ALLOWED_BASE_PATHS), so this is the only path a Sales Agent
// has to this data, by design.
// ---------------------------------------------------------------------

// MODULE 6 - MY LEADS
const listMyLeads = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const leads = await SalesInquiry.find({ salesAgent: agent._id, status: { $in: ['Waiting for Stock', 'Newly Available'] } })
    .populate('matchedItem', 'itemId name sku')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: leads });
});

const recordMyLeadFollowUpOutcome = asyncHandler(async (req, res) => {
  const agent = await requireOwnAgent(req);
  const inquiry = await SalesInquiry.findOne({ _id: req.params.id, salesAgent: agent._id });
  if (!inquiry) throw ApiError.notFound('Lead not found');

  inquiry.followUpOutcome = req.body.outcome;
  inquiry.followUpAt = new Date();
  inquiry.followUpBy = req.user._id;
  if (req.body.notes !== undefined) inquiry.notes = req.body.notes;
  await inquiry.save();

  await recordAudit({
    entityType: 'SalesInquiry',
    entityId: inquiry._id,
    action: 'FOLLOW_UP_OUTCOME',
    user: req.user,
    toValue: { outcome: req.body.outcome },
  });
  res.json({ success: true, data: inquiry });
});

module.exports = {
  getDashboard,
  listMyCommissions,
  listMyOwners,
  getMyOwner,
  listMyBuyers,
  getMyBuyer,
  listMySales,
  listMyInvoices,
  getMyInvoice,
  getMyInvoicePdf,
  getMyPerformance,
  listMyLeads,
  recordMyLeadFollowUpOutcome,
};
