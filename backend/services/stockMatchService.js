const crypto = require('crypto');
const Item = require('../models/Item');
const SalesInquiry = require('../models/SalesInquiry');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const { recordAudit } = require('../utils/audit');
const { events } = require('./notificationService');
const { normalizeText, normalizeDimension } = require('../utils/itemGrouping');

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The ERP's one authoritative availability rule (see dashboardController's
// Item.countDocuments({status: 'Available for Sale'})): an item is available
// if and only if its status is exactly 'Available for Sale' and it is not
// archived. There is no separate reserved/allocated concept anywhere in this
// codebase - this function intentionally does not invent one. Serialized
// items (the default trackingType) contribute exactly 1 unit; Batch items
// contribute their own `quantity` field, which is the only quantity figure
// the rest of the app already trusts for that tracking type (kept
// up to date by Phase INV-C's FIFO stock allocation).
function availableQuantity(item) {
  if (item.isArchived || item.status !== 'Available for Sale') return 0;
  if (item.trackingType === 'Batch') return item.quantity || 0;
  return 1;
}

// Phase INV-D: replaces the old two-tier Strict (itemId/sku/model identity
// equality) + Flexible (brand+category+optional model) matching entirely,
// per the approved rule - the new matching criteria are exactly Name +
// Category + Brand + Size (Length x Width x Height), normalized the same
// way INV-B's own grouping key already normalizes them (case-insensitive,
// trimmed, repeated-whitespace-collapsed text; numeric dimension equality
// in ft) - reusing utils/itemGrouping.js's normalizeText/normalizeDimension
// rather than duplicating that logic. sku/model/serialNumber/itemId are
// never read here any more (their database fields and historical Invoice
// snapshots are completely untouched elsewhere - see Item.js/Invoice.js).
//
// Per-field outcome: 'equal' (both sides present and normalized-equal),
// 'conflict' (both sides present and normalized-different), or 'unknown'
// (either side blank/missing - never confirmable either way).
function fieldOutcome(inquiryValue, itemValue) {
  const a = normalizeText(inquiryValue);
  const b = normalizeText(itemValue);
  if (!a || !b) return 'unknown';
  return a === b ? 'equal' : 'conflict';
}

// Size is one combined criterion across all three dimensions: 'conflict' if
// any dimension both sides specify disagrees; 'equal' only if every
// dimension is confirmable and they all agree; 'unknown' otherwise (at
// least one dimension could not be confirmed on either side, but nothing
// outright disagreed).
function sizeOutcome(inquiry, item) {
  let anyUnknown = false;
  for (const dim of ['length', 'width', 'height']) {
    const a = normalizeDimension(inquiry[dim]);
    const b = normalizeDimension(item[dim]);
    if (!a || !b) {
      anyUnknown = true;
      continue;
    }
    if (a !== b) return 'conflict';
  }
  return anyUnknown ? 'unknown' : 'equal';
}

// Decision design (approved framework applied, not guessed past it - see
// the INV-D final report for the full reasoning): Name is the mandatory
// anchor. Without a confirmed Name match there is no match of any kind -
// mirroring the old Strict tier's role as the one high-confidence identity
// signal, and preventing every "Waiting for Stock" inquiry from weakly
// matching every item in a shared category. Once Name is confirmed, an
// explicit conflict on Category, Brand or Size excludes the item entirely
// (never ambiguous - preserves the old "explicit conflict is never
// interchangeable" rule exactly). Only when nothing conflicts, but
// Category, Brand or Size cannot all be confirmed (something is missing on
// either side), is the result ambiguous (manual review) rather than
// confirmed - directly implementing "missing or incomplete required
// matching information must not produce a confirmed automatic match."
function evaluateNewMatch(inquiry, item) {
  if (fieldOutcome(inquiry.productName, item.name) !== 'equal') return null;

  const categoryOutcome = fieldOutcome(inquiry.category, item.category);
  const brandOutcome = fieldOutcome(inquiry.brand, item.brand);
  const sizeRes = sizeOutcome(inquiry, item);
  if (categoryOutcome === 'conflict' || brandOutcome === 'conflict' || sizeRes === 'conflict') return null;

  const allConfirmed = categoryOutcome === 'equal' && brandOutcome === 'equal' && sizeRes === 'equal';
  if (allConfirmed) {
    return {
      ambiguous: false,
      reason: `Match confirmed: Name, Category, Brand and Size all match item ${item.itemId}.`,
    };
  }

  const missing = [];
  if (categoryOutcome !== 'equal') missing.push('Category');
  if (brandOutcome !== 'equal') missing.push('Brand');
  if (sizeRes !== 'equal') missing.push('Size (Length x Width x Height)');
  return {
    ambiguous: true,
    reason: `Name matches item ${item.itemId} and nothing conflicts, but ${missing.join(', ')} cannot be confirmed (missing on the inquiry or the item) - insufficient information to auto-confirm compatibility.`,
  };
}

function buildDedupeKey(inquiryId, itemId, stockEventToken) {
  return crypto.createHash('md5').update(`${inquiryId}|${itemId}|${stockEventToken}`).digest('hex');
}

// Core decision for one (inquiry, item) pair. Does not touch the database -
// pure evaluation, so it is trivially unit-testable and reusable from both
// the per-item recheck (Phase C triggers) and an eventual on-demand re-match.
// matchType is always 'Flexible' for every match this (post-INV-D) engine
// produces, confirmed or ambiguous - there is no more a separate identity-
// equality tier. 'Strict' remains a valid, unused-going-forward enum value
// solely so historical alert records created before this phase keep their
// original, accurate label.
function evaluatePair(inquiry, item) {
  if (item.isArchived || item.status !== 'Available for Sale') return null;

  const match = evaluateNewMatch(inquiry, item);
  if (!match) return null;
  return { matchType: 'Flexible', ...match };
}

// Phase C entry point: a single Item has just become (or remained)
// 'Available for Sale'. Recheck every inquiry currently 'Waiting for Stock'
// against this one item, create a StockAvailabilityAlert per qualifying
// inquiry (deduped per inquiry+item+stock-event), and update each matched
// inquiry's denormalized best-match fields. Never throws past its own
// try/catch per inquiry, so one bad inquiry can never abort the rest of the
// batch or the caller's own transaction.
async function recheckForItem(itemId) {
  const results = [];
  const item = await Item.findById(itemId);
  if (!item || item.isArchived || item.status !== 'Available for Sale') return results;

  const stockEventToken = item.updatedAt ? item.updatedAt.toISOString() : String(item._id);
  const waitingInquiries = await SalesInquiry.find({ status: 'Waiting for Stock' }).sort({ createdAt: 1 });

  for (const inquiry of waitingInquiries) {
    try {
      const outcome = await evaluateAndRecordMatch(inquiry, item, stockEventToken);
      if (outcome) results.push(outcome);
    } catch (err) {
      // A single inquiry's evaluation failing (e.g. a transient dedupe race)
      // must never block the rest of the batch or the stock-status change
      // that triggered this recheck.
      results.push({ inquiryId: inquiry._id, error: err.message });
    }
  }
  return results;
}

// Re-verifies stock state immediately before writing anything (handles the
// race where the item was proposed/sold between the trigger and now), then
// creates the alert record and updates the inquiry's denormalized fields.
// Idempotent: a duplicate dedupeKey (same inquiry+item+stock-event) throws a
// Mongo E11000 error, which is caught and treated as "already alerted",
// never as a failure.
async function evaluateAndRecordMatch(inquiry, item, stockEventToken) {
  const match = evaluatePair(inquiry, item);
  if (!match) return null;

  // Recheck current stock state immediately before creating an alert.
  const freshItem = await Item.findById(item._id);
  if (!freshItem || freshItem.isArchived || freshItem.status !== 'Available for Sale') return null;

  const quantityAvailable = availableQuantity(freshItem);
  const quantityRequested = inquiry.quantity || 1;
  const insufficientQuantity = quantityAvailable < quantityRequested;

  const needsManualReview = Boolean(match.ambiguous) || insufficientQuantity;
  const reason = insufficientQuantity
    ? `${match.reason} However, only ${quantityAvailable} unit(s) are available against the requested ${quantityRequested} - flagged for manual review rather than an automatic alert.`
    : match.reason;

  const dedupeKey = buildDedupeKey(inquiry._id, freshItem._id, stockEventToken);

  let alert;
  try {
    alert = await StockAvailabilityAlert.create({
      inquiry: inquiry._id,
      item: freshItem._id,
      matchType: match.matchType,
      matchReason: reason,
      needsManualReview,
      quantityRequested,
      quantityAvailable,
      dedupeKey,
    });
  } catch (err) {
    if (err.code === 11000) return null; // already alerted for this exact stock event
    throw err;
  }

  inquiry.matchedItem = freshItem._id;
  inquiry.matchType = match.matchType;
  inquiry.matchReason = reason;
  inquiry.needsManualReview = needsManualReview;
  // Only an auto-confirmed (non-ambiguous, sufficient-quantity) match moves
  // the inquiry to 'Newly Available' - an ambiguous/insufficient match stays
  // 'Waiting for Stock' with needsManualReview=true so staff can see it
  // without the customer being alerted on an uncertain match.
  if (!needsManualReview) inquiry.status = 'Newly Available';
  await inquiry.save();

  await recordAudit({
    entityType: 'SalesInquiry',
    entityId: inquiry._id,
    action: needsManualReview ? 'STOCK_MATCH_MANUAL_REVIEW' : 'STOCK_MATCH_FOUND',
    remarks: reason,
  });

  // Phase F: WhatsApp channel, post-commit (the alert and inquiry update
  // above are already saved) and only for a confirmed, non-ambiguous,
  // sufficient-quantity match - never for a manual-review one. A WhatsApp
  // failure here is recorded on the alert and never thrown - it must not
  // undo the match or the inquiry status change that already succeeded.
  if (!needsManualReview) {
    await sendWhatsAppForAlert(alert, inquiry, freshItem);
  }

  return { inquiryId: inquiry._id, itemId: freshItem._id, alertId: alert._id, needsManualReview };
}

// Sends (or retries) the WhatsApp alert for one existing StockAvailabilityAlert
// document and records the outcome on that SAME document - never creates a
// second alert, so a retry can never duplicate a customer-facing message.
// Dashboard visibility (the inquiry's status/matchedItem) is entirely
// unaffected by this function succeeding or failing - the two channels are
// tracked completely separately on the alert's own `whatsapp` sub-object.
async function sendWhatsAppForAlert(alert, inquiry, item) {
  alert.whatsapp.attempts += 1;
  try {
    const result = await events.stockAvailable(inquiry, item);
    alert.whatsapp.status = result.demo ? 'DemoSent' : 'Sent';
    alert.whatsapp.sentAt = new Date();
    alert.whatsapp.lastError = undefined;
  } catch (err) {
    // err.message only (sendWhatsApp's own thrown Error never includes the
    // Authorization header or token) - never the raw provider
    // request/response object, so no credential can reach this log field.
    alert.whatsapp.status = 'Failed';
    alert.whatsapp.lastError = err.message;
  }
  await alert.save();
  return alert;
}

// Office-facing manual retry (Phase F): only ever re-attempts a send on an
// alert that is currently in the 'Failed' state - a 'Sent'/'DemoSent' alert
// is never resent, so this can never produce a duplicate customer message.
async function retryWhatsAppAlert(alertId) {
  const alert = await StockAvailabilityAlert.findById(alertId);
  if (!alert) return null;
  if (alert.whatsapp.status !== 'Failed') return alert;

  const inquiry = await SalesInquiry.findById(alert.inquiry);
  const item = await Item.findById(alert.item);
  if (!inquiry || !item) return alert;

  return sendWhatsAppForAlert(alert, inquiry, item);
}

// Phase C entry point for every stock-availability trigger site
// (itemController.createItem/changeStatus, saleProposalController's
// cancellation path, approvalController's rejection path). Never throws -
// a matching failure must never block or roll back the stock transition
// that already succeeded and was already saved by the caller.
async function triggerStockRecheck(itemId) {
  try {
    // Calls through module.exports (not the local function reference
    // directly) so tests can jest.spyOn(stockMatchService, 'recheckForItem')
    // to simulate a matching-engine failure without touching real data.
    return await module.exports.recheckForItem(itemId);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[stockMatchService] recheck failed for item ${itemId}:`, err.message);
    return [];
  }
}

module.exports = {
  availableQuantity,
  evaluatePair,
  recheckForItem,
  evaluateAndRecordMatch,
  triggerStockRecheck,
  retryWhatsAppAlert,
  buildDedupeKey,
};
