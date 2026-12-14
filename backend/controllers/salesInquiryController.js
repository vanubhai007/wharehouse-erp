const SalesInquiry = require('../models/SalesInquiry');
const Buyer = require('../models/Buyer');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { assertNoDependents } = require('../utils/dependencyGuard');
const { generateYearlyId, generateBuyerId } = require('../utils/idGenerator');
const { getPagination, buildPaginatedResult } = require('../utils/paginate');
const { searchRegex } = require('../utils/searchRegex');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const stockMatchService = require('../services/stockMatchService');
const { resolveOptionalItemRef } = require('../utils/itemRef');
const { resolveOptionalAgentRef } = require('../utils/agentRef');
const Item = require('../models/Item');
const Customer = require('../models/Customer');

// Lead-to-Stock Availability Alert feature: these fields are written only by
// stockMatchService and the dedicated follow-up-outcome endpoint, never by
// the generic create/update request body (same spirit as the project rule
// to never trust client-supplied role/permission/id values). `salesAgent`
// is NOT in this list - it predates Phase F and office roles with
// salesInquiries.create/edit permission may still assign it directly
// (format+existence+not-archived validated via resolveOptionalAgentRef,
// same as Customer.salesAgent) - see resolveSalesInquiryAgent below for
// how this coexists with Phase F's automatic Customer-derived default.
//
// Phase INV-E: convertedToBuyer/convertedAt join this list for the same
// reason - they are written only by the dedicated convertToBuyer endpoint
// (which also guards against re-conversion and derives buyerId itself),
// never by the generic create/update body. updateInquiry already listed
// them explicitly in its own immutable array before this phase; createInquiry
// had no equivalent protection at all, letting a client forge a fake
// "already converted" inquiry (pointing at any Buyer id, with any date,
// bypassing convertToBuyer's own audit trail and re-conversion guard)
// directly at creation time - that gap is what this addition closes.
const SYSTEM_MANAGED_FIELDS = ['matchedItem', 'matchType', 'matchReason', 'needsManualReview', 'followUpOutcome', 'followUpAt', 'followUpBy', 'convertedToBuyer', 'convertedAt'];

// Phase F: derives the default salesAgent from the selected Item's owner
// Customer's linked agent. Returns null when there is no item, the item
// has no owner, or the owner has no linked agent (all normal, expected
// states, not errors).
async function deriveSalesAgentFromItem(itemId) {
  if (!itemId) return null;
  const item = await Item.findById(itemId).select('owner');
  if (!item || !item.owner) return null;
  const customer = await Customer.findById(item.owner).select('salesAgent');
  return (customer && customer.salesAgent) || null;
}

// Resolves salesAgent for create/update: an explicit value from the client
// (already gated by the salesInquiries.create/edit permission - this is
// the same trusted-office-role direct-assignment capability the Lead-to-
// Stock Agent Portal self-scoping has always relied on) always wins,
// format/existence/not-archived validated exactly like Customer.salesAgent
// - "prevent unauthorized client-supplied Agent IDs" means never accepting
// a malformed or nonexistent one, not forbidding a trusted caller from
// naming a real agent directly. Only when the client does not mention
// salesAgent at all does it fall back to the Phase F automatic
// Customer-derived default from the selected item.
async function resolveSalesInquiryAgent(body, itemRef) {
  if (body.salesAgent !== undefined) return resolveOptionalAgentRef(body.salesAgent);
  return deriveSalesAgentFromItem(itemRef);
}

function stripSystemManagedFields(body) {
  const clean = { ...body };
  for (const key of SYSTEM_MANAGED_FIELDS) delete clean[key];
  return clean;
}

// Phase INV-E: 'Converted' remains a valid SalesInquiry.status enum value
// (existing historical records hold it, and convertToBuyer below sets it
// directly on its own document instance - neither goes through this check),
// but it must never be reachable through a client-supplied request body on
// the generic create/update/status endpoints - only the dedicated,
// audited, re-conversion-guarded convertToBuyer action may produce a
// Converted inquiry. Checked wherever `status` can arrive in a request body.
function rejectClientConvertedStatus(status) {
  if (status === 'Converted') {
    throw ApiError.badRequest('Status cannot be set to Converted directly - use the Convert to Buyer action instead.');
  }
}

const listInquiries = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  // Backward compatible: a single status value behaves exactly as before.
  // A comma-separated list (new, used by the Dashboard's Stock Availability
  // Leads section) matches any of the given statuses.
  if (req.query.status) {
    const statuses = req.query.status.split(',').map((s) => s.trim()).filter(Boolean);
    filter.status = statuses.length > 1 ? { $in: statuses } : statuses[0];
  }
  if (req.query.priority) filter.priority = req.query.priority;
  if (req.query.assignedTo) filter.assignedTo = req.query.assignedTo;
  if (req.query.search) {
    const term = searchRegex(req.query.search);
    filter.$or = [
      { contactName: term },
      { phone: term },
      { email: term },
      { company: term },
      { inquiryNumber: term },
      { productName: term },
      { productId: term },
    ];
  }
  const [inquiries, total] = await Promise.all([
    SalesInquiry.find(filter)
      .populate('assignedTo', 'name role')
      .populate('convertedToBuyer', 'buyerId name businessName')
      .populate('matchedItem', 'itemId name sku')
      .populate('item', 'itemId name sku category mainPhoto')
      .populate('salesAgent', 'name')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    SalesInquiry.countDocuments(filter),
  ]);
  res.json({ success: true, ...buildPaginatedResult(inquiries, total, page, limit) });
});

const getInquiry = asyncHandler(async (req, res) => {
  const inquiry = await SalesInquiry.findById(req.params.id)
    .populate('assignedTo', 'name role')
    .populate('buyer', 'buyerId name businessName')
    .populate('convertedToBuyer', 'buyerId name businessName')
    .populate('item', 'itemId name sku category mainPhoto')
    .populate('salesAgent', 'name');
  if (!inquiry) throw ApiError.notFound('Sales inquiry not found');
  res.json({ success: true, data: inquiry });
});

const createInquiry = asyncHandler(async (req, res) => {
  const inquiryNumber = await generateYearlyId('SI-', 'salesInquiry');
  const body = stripSystemManagedFields(req.body);
  rejectClientConvertedStatus(body.status);
  // Optional Item Picker (Phase D): existence-checked here, format already
  // checked by salesInquiryValidator's isMongoId(). Free-text
  // productName/productId are completely unaffected either way.
  const itemRef = await resolveOptionalItemRef(body.item);
  if (itemRef === undefined) delete body.item;
  else body.item = itemRef;
  // Phase F: an explicit, validated salesAgent from the client wins;
  // otherwise it defaults to the selected item's owner's linked agent.
  body.salesAgent = await resolveSalesInquiryAgent(body, itemRef);
  const inquiry = await SalesInquiry.create({ ...body, inquiryNumber, createdBy: req.user._id });
  await recordAudit({ entityType: 'SalesInquiry', entityId: inquiry._id, action: 'CREATE', user: req.user, toValue: { inquiryNumber } });
  res.status(201).json({ success: true, data: inquiry });
});

const updateInquiry = asyncHandler(async (req, res) => {
  const inquiry = await SalesInquiry.findById(req.params.id);
  if (!inquiry) throw ApiError.notFound('Sales inquiry not found');

  // convertedToBuyer/convertedAt now live in SYSTEM_MANAGED_FIELDS itself
  // (Phase INV-E) - kept out of this literal to avoid listing them twice.
  const immutable = ['inquiryNumber', ...SYSTEM_MANAGED_FIELDS];
  const body = { ...req.body };
  rejectClientConvertedStatus(body.status);
  let itemChanged = false;
  if ('item' in body) {
    body.item = await resolveOptionalItemRef(body.item);
    itemChanged = true;
  }
  // Phase F: an explicit, validated salesAgent in this request always wins
  // (same trusted-office-role direct-assignment capability Lead-to-Stock
  // already relied on); otherwise, only when the item itself is part of
  // this request, fall back to the item's owner's linked agent as the
  // default. Neither case applies, salesAgent is left exactly as it was.
  if ('salesAgent' in body) {
    body.salesAgent = await resolveOptionalAgentRef(body.salesAgent);
  } else if (itemChanged) {
    body.salesAgent = await deriveSalesAgentFromItem(body.item);
  }
  for (const key of Object.keys(body)) {
    if (!immutable.includes(key)) inquiry[key] = body[key];
  }
  inquiry.updatedBy = req.user._id;
  await inquiry.save();

  await recordAudit({ entityType: 'SalesInquiry', entityId: inquiry._id, action: 'UPDATE', user: req.user });
  res.json({ success: true, data: inquiry });
});

const updateStatus = asyncHandler(async (req, res) => {
  const inquiry = await SalesInquiry.findById(req.params.id);
  if (!inquiry) throw ApiError.notFound('Sales inquiry not found');
  if (inquiry.status === 'Converted') {
    throw ApiError.conflict('This inquiry has already been converted and its status can no longer be changed');
  }
  rejectClientConvertedStatus(req.body.status);

  const from = inquiry.status;
  inquiry.status = req.body.status;
  if (req.body.followUpDate !== undefined) inquiry.followUpDate = req.body.followUpDate;
  if (req.body.notes !== undefined) inquiry.notes = req.body.notes;
  await inquiry.save();

  await recordAudit({ entityType: 'SalesInquiry', entityId: inquiry._id, action: 'STATUS_CHANGE', user: req.user, fromValue: from, toValue: inquiry.status });
  res.json({ success: true, data: inquiry });
});

// Phase E: records a sales follow-up outcome (Contacted/Interested/Not
// Interested/Follow-up Required/Converted to Sale). Deliberately does NOT
// touch `status` - that field drives the stock-matching workflow
// (Waiting for Stock/Newly Available) and is a separate concern from
// tracking what a salesperson did about it. `notes` is the same existing
// free-text field already used elsewhere on this model, reused rather than
// duplicated.
const recordFollowUpOutcome = asyncHandler(async (req, res) => {
  const inquiry = await SalesInquiry.findById(req.params.id);
  if (!inquiry) throw ApiError.notFound('Sales inquiry not found');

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

// Phase F: the dashboard-alert and WhatsApp-delivery history for this
// inquiry, read-only. Dashboard visibility is the alert's own existence
// (dashboardAlertAt); WhatsApp delivery is tracked entirely separately on
// the same document's `whatsapp` sub-object - never conflated.
const listAlerts = asyncHandler(async (req, res) => {
  const alerts = await StockAvailabilityAlert.find({ inquiry: req.params.id })
    .populate('item', 'itemId name sku')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: alerts });
});

// Phase F: manually retry a WhatsApp send that previously failed. Always
// targets the SAME existing alert document (never creates a new one), and
// stockMatchService.retryWhatsAppAlert itself is a no-op for any alert that
// is not currently 'Failed' - so this can never re-send an already-delivered
// (or demo) message, and can never produce a duplicate customer alert.
const retryWhatsAppAlert = asyncHandler(async (req, res) => {
  const alert = await StockAvailabilityAlert.findOne({ _id: req.params.alertId, inquiry: req.params.id });
  if (!alert) throw ApiError.notFound('Alert not found');

  const updated = await stockMatchService.retryWhatsAppAlert(alert._id);
  res.json({ success: true, data: updated });
});

// Converts a qualified inquiry's contact details into a full Buyer record,
// so it can go on to be linked to sale proposals like any other buyer.
const convertToBuyer = asyncHandler(async (req, res) => {
  const inquiry = await SalesInquiry.findById(req.params.id);
  if (!inquiry) throw ApiError.notFound('Sales inquiry not found');
  if (inquiry.convertedToBuyer) {
    throw ApiError.conflict('This inquiry has already been converted to a buyer');
  }

  const buyerId = await generateBuyerId();
  const buyer = await Buyer.create({
    buyerId,
    name: inquiry.contactName,
    businessName: inquiry.company,
    phone: inquiry.phone,
    email: inquiry.email,
    createdBy: req.user._id,
  });

  inquiry.convertedToBuyer = buyer._id;
  inquiry.buyer = buyer._id;
  inquiry.convertedAt = new Date();
  inquiry.status = 'Converted';
  await inquiry.save();

  await recordAudit({ entityType: 'SalesInquiry', entityId: inquiry._id, action: 'CONVERT_TO_BUYER', user: req.user, toValue: { buyerId } });
  res.status(201).json({ success: true, data: { inquiry, buyer } });
});

// Global Delete Management System, Phase 1: a Sales Inquiry is pure lead
// data, with exactly one thing that can reference it - a
// StockAvailabilityAlert, created by the Lead-to-Stock matching engine
// (stockMatchService) once a matching item becomes available. Blocked if
// any exist, so an inquiry's alert history is never silently orphaned.
// Admin-only by default (deleteRoles in scripts/seedRolePermissions.js).
const deleteInquiry = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this inquiry.');

  const inquiry = await SalesInquiry.findById(req.params.id);
  if (!inquiry) throw ApiError.notFound('Sales inquiry not found');

  await assertNoDependents(inquiry._id, [
    { model: StockAvailabilityAlert, field: 'inquiry', label: 'stock availability alert(s)' },
  ], { entityLabel: 'inquiry' });

  await inquiry.deleteOne();
  await recordAudit({ entityType: 'SalesInquiry', entityId: inquiry._id, action: 'DELETE', user: req.user, remarks: reason, toValue: { contactName: inquiry.contactName, productName: inquiry.productName } });
  res.json({ success: true, message: 'Sales inquiry deleted' });
});

module.exports = {
  listInquiries,
  getInquiry,
  createInquiry,
  updateInquiry,
  updateStatus,
  recordFollowUpOutcome,
  listAlerts,
  retryWhatsAppAlert,
  convertToBuyer,
  deleteInquiry,
};
