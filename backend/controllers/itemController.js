const mongoose = require('mongoose');
const Item = require('../models/Item');
const Customer = require('../models/Customer');
const WarehouseLocation = require('../models/WarehouseLocation');
const SaleProposal = require('../models/SaleProposal');
const Invoice = require('../models/Invoice');
const StockAllocation = require('../models/StockAllocation');
const Expense = require('../models/Expense');
const Refurbishment = require('../models/Refurbishment');
const SalesInquiry = require('../models/SalesInquiry');
const BuyerEnquiry = require('../models/BuyerEnquiry');
const StockAvailabilityAlert = require('../models/StockAvailabilityAlert');
const AgentCommission = require('../models/AgentCommission');
const Dispatch = require('../models/Dispatch');
const Settlement = require('../models/Settlement');
const Payment = require('../models/Payment');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { generateId, generateItemId } = require('../utils/idGenerator');
const { buildItemGroupKey } = require('../utils/itemGrouping');
const { getPagination, buildPaginatedResult } = require('../utils/paginate');
const { searchRegex } = require('../utils/searchRegex');
const { mapUploadedFiles } = require('../utils/fileMapper');
const { sanitizeFileRefs, sanitizeSingleFileRef } = require('../utils/fileRefs');
const { isWholeRupee } = require('../utils/money');
const { assertNoDependents } = require('../utils/dependencyGuard');
const { generateItemQr } = require('../services/qrService');
const { getItemCostSheet } = require('../services/costService');
const stockMatchService = require('../services/stockMatchService');
const { ITEM_STATUS_TRANSITIONS, ITEM_STATUS, COMPLETED_ITEM_STATUSES } = require('../config/constants');
const { isTransitionAllowed } = require('../utils/statusTransition');
const Settings = require('../models/Settings');
const { generateTablePdf, assertPdfRowLimit, formatINR, formatDateIST } = require('../services/pdfService');

const ITEM_FILE_FIELDS = { photos: 'items', documents: 'items' };

// Phase INV-B (security fix, the same explicit-allowlist pattern already
// applied to Payment/Refurbishment/Customer/Buyer/WarehouseLocation/Buyer/
// SalesAgent in earlier phases): every legitimate creatable field, derived
// from the actual model/validator/frontend form - never a raw req.body
// spread. status/isArchived/archivedAt/archivedBy/archiveReason/
// restoredAt/restoredBy/restoreReason/qrCodeUrl/qrCodePublicId/createdBy
// are deliberately never assignable at creation: status always starts at
// the model's own default ('Available for Sale' - see Item.js), and the
// QR/archive/audit fields are always server-controlled. salesAgent IS included - there is
// no existing permission check on who may set it at item creation (unlike
// Customer's Admin-only resolveCustomerSalesAgent), so it is preserved
// here exactly as-is, neither tightened nor loosened by this phase.
const ITEM_CREATE_FIELDS = [
  'name', 'category', 'description', 'brand', 'model', 'serialNumber', 'sku',
  'owner', 'salesAgent', 'trackingType', 'quantity', 'unit',
  'length', 'width', 'height',
  'purchaseSource', 'purchaseDate', 'purchaseCost', 'estimatedResaleValue', 'mrp', 'hrMartPrice',
  'condition', 'currentLocation', 'storageAreaSqFt', 'receivedDate', 'expectedDispatchDate',
  'mainPhoto', 'photos', 'documents',
];

function pickItemCreateFields(body) {
  const picked = {};
  for (const key of ITEM_CREATE_FIELDS) {
    if (body[key] !== undefined) picked[key] = body[key];
  }
  return picked;
}

// Optional ?ids=<id>,<id>,... limits the result to those items (the
// "Download Selected" PDF). Capped so the request URL stays short; owner and
// other filters are not capped here - the PDF's 2,000-row limit applies.
const MAX_SELECTED_IDS = 200;

function parseSelectedIds(value) {
  const ids = [...new Set(String(value).split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) throw ApiError.badRequest('No items selected.');
  if (ids.length > MAX_SELECTED_IDS) throw ApiError.badRequest(`Select at most ${MAX_SELECTED_IDS} items for one PDF.`);
  if (!ids.every((id) => /^[a-f\d]{24}$/i.test(id))) throw ApiError.badRequest('Invalid item selection.');
  return ids;
}

// Builds the inventory list query from its filters. Shared by the list and
// the PDF export so both always return the same items.
async function buildItemFilter(query) {
  // {$ne: true} rather than a literal `false` match - a pre-existing Item
  // document (created before this field existed, or inserted by any path
  // that bypasses Mongoose) has isArchived simply absent in its stored
  // BSON. MongoDB's query engine, unlike a hydrated Mongoose document,
  // does not know about this field's schema default, so a literal
  // `isArchived: false` filter would silently exclude every such
  // pre-existing record from the default list - {$ne: true} correctly
  // treats "false" and "absent" the same way. Same fix already applied to
  // Customer/Buyer/SalesAgent/WarehouseLocation/Expense's own list filters
  // during D-1A; this closes the identical gap found in Item's own
  // pre-existing filter.
  const filter = { isArchived: { $ne: true } };
  if (query.ids !== undefined) filter._id = { $in: parseSelectedIds(query.ids) };
  if (query.status) filter.status = query.status;
  if (query.category) filter.category = query.category;
  if (query.owner) filter.owner = query.owner;
  if (query.currentLocation) filter.currentLocation = query.currentLocation;
  if (query.includeArchived === 'true') delete filter.isArchived;
  // Hide Sold/Dispatched/Delivered/Closed items from the default active
  // Inventory List (opt-in: only ItemList.jsx's "Show Sold / Completed
  // Items" toggle sends this, so every other existing caller of this
  // filter - BulkStickerModal, RefurbishmentForm, the PDF export, etc. -
  // is completely unaffected). Skipped whenever a specific `status` was
  // already requested above, so that explicit choice always wins.
  if (query.excludeCompleted === 'true' && !filter.status) {
    filter.status = { $nin: COMPLETED_ITEM_STATUSES };
  }
  // Bug fix (New Sale Proposal item dropdown): `sellable=true` is an
  // additive, opt-in filter for "genuinely eligible to be proposed for
  // sale right now" - status alone is not enough for a 'Batch'-tracked
  // item. Phase INV-C's itemStatusIsProposalDriven design deliberately
  // never flips a Batch item's status away from 'Available for Sale'
  // even once FIFO allocation has reserved its entire remaining quantity
  // (status lives on SaleProposal/StockAllocation instead - see
  // saleProposalController.js's own comment on this) - so a fully-
  // reserved Batch item was staying listed as "available" forever. A
  // Serialized item has no such gap (its status already leaves
  // 'Available for Sale' the moment it is proposed), so this only adds a
  // condition for Batch items; every other existing caller of this
  // filter (plain `status=Available for Sale`, used by inventory lists/
  // reports/dashboard) is completely unaffected, since none of them pass
  // this new parameter.
  if (query.sellable === 'true') {
    filter.status = 'Available for Sale';
    filter.$and = (filter.$and || []).concat([{ $or: [{ trackingType: { $ne: 'Batch' } }, { quantity: { $gt: 0 } }] }]);
  }
  if (query.search) {
    const term = searchRegex(query.search);
    const or = [{ name: term }, { sku: term }, { itemId: term }, { serialNumber: term }];
    // Owner is a reference, not a text field on Item itself - resolve
    // matching Customer/Owner records first so searching by owner name
    // still works (Phase: inventory search by Owner/customer name).
    const matchingOwners = await Customer.find({ $or: [{ name: term }, { businessName: term }] }, '_id');
    if (matchingOwners.length > 0) or.push({ owner: { $in: matchingOwners.map((o) => o._id) } });
    filter.$or = or;
  }
  return filter;
}

const listItems = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = await buildItemFilter(req.query);

  const [items, total] = await Promise.all([
    Item.find(filter)
      .populate('owner', 'customerId name businessName')
      .populate('currentLocation', 'code zone')
      // _id breaks createdAt ties so pages never overlap or skip records.
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit),
    Item.countDocuments(filter),
  ]);
  res.json({ success: true, ...buildPaginatedResult(items, total, page, limit) });
});

// Shared by both creation paths below: builds the one-time locationHistory
// entry for a brand-new item, exactly as before this phase. Never called
// for a batch APPENDED to an existing grouped item - that item's own
// location/placement is left completely untouched by a restock.
async function buildOpeningLocationHistory(body) {
  if (!body.currentLocation || !body.storageAreaSqFt) return undefined;
  const location = await WarehouseLocation.findById(body.currentLocation);
  if (!location) throw ApiError.badRequest('Invalid warehouse location');
  const rate = location.ratePerSqFtPerMonth ?? (await Settings.getSettings()).defaultRatePerSqFtPerMonth;
  return [{ location: location._id, areaSqFt: body.storageAreaSqFt, ratePerSqFtPerMonth: rate, startDate: body.receivedDate || new Date() }];
}

async function finalizeNewItem(item, req) {
  const qr = await generateItemQr(item.itemId, item._id);
  item.qrCodeUrl = qr.url;
  item.qrCodePublicId = qr.publicId;
  item.barcodeValue = item.itemId;
  await item.save();
  await recordAudit({ entityType: 'Item', entityId: item._id, action: 'CREATE', user: req.user, toValue: { itemId: item.itemId, status: item.status } });
  // Lead-to-Stock Availability Alert trigger: every freshly created item now
  // starts 'Available for Sale' (the model's default - see Item.js), so
  // this fires on every creation, matching any already-waiting inquiry
  // immediately - the identical guarded call changeStatus already makes
  // when an item later transitions back into this status.
  if (item.status === 'Available for Sale') {
    await stockMatchService.triggerStockRecheck(item._id);
  }
}

// trackingType 'Serialized' (the default): one item = one individually
// tracked physical unit. Unchanged in behavior from before this phase,
// other than now being built from an explicit allowlist (payload) instead
// of a raw req.body spread - never grouped, never given purchaseBatches.
async function createSerializedItem(req, res, payload) {
  const itemId = await generateItemId();
  const locationHistory = await buildOpeningLocationHistory(payload);

  const item = await Item.create({
    ...payload,
    itemId,
    locationHistory,
    statusHistory: [{ to: 'Available for Sale', changedBy: req.user._id, changedByName: req.user.name, remarks: 'Item created' }],
    createdBy: req.user._id,
  });

  await finalizeNewItem(item, req);
  res.status(201).json({ success: true, data: item });
}

// trackingType 'Batch': Phase INV-B grouping + purchase-batch history.
// Looks for an existing, non-archived, 'Batch'-tracked Item whose
// groupKey matches (Owner + normalized Name/Category/Brand + Length x
// Width x Height + Condition - see utils/itemGrouping.js). A match means
// this is a restock: append a new purchase batch and resynchronize the
// derived total `quantity`. No match means this is the first unit of a
// brand-new group: create the Item with its first (opening) batch.
//
// Wrapped in a transaction (the same mongoose session pattern already
// used elsewhere in this file for archive/restore) so the read-then-write
// is as atomic as this codebase's existing tooling allows. This NARROWS
// but does not fully close the race between two concurrent "first item in
// a brand-new group" requests - see the INV-B final report's "database
// index requirement" section for why the partial-unique-index that would
// fully close it was deliberately not applied in this phase. The E11000
// catch below exists so this code is already forward-compatible with that
// index once it is separately approved and added - it is not expected to
// ever actually fire today, since no such index exists yet.
async function createOrAppendBatchItem(req, res, payload) {
  const quantity = Number(payload.quantity) || 1;
  const groupKey = buildItemGroupKey({
    owner: payload.owner,
    name: payload.name,
    category: payload.category,
    brand: payload.brand,
    length: payload.length,
    width: payload.width,
    height: payload.height,
    condition: payload.condition || 'Good',
  });

  const batchId = await generateId('BATCH-', 'itemBatch');
  const batch = {
    batchId,
    quantity,
    remainingQuantity: quantity,
    unitCost: payload.purchaseCost,
    purchaseDate: payload.purchaseDate,
    purchaseSource: payload.purchaseSource,
    createdBy: req.user._id,
    createdAt: new Date(),
  };

  // Pre-generated outside the transaction (matching the existing
  // createAgent/archiveAgent convention in this codebase) - wasted on the
  // "found an existing group, just appending a batch" path, which simply
  // leaves a gap in the ITM- sequence, exactly as already-tolerated
  // elsewhere (e.g. first-admin setup's claimed-but-unused Counter slot).
  const itemId = await generateItemId();
  const locationHistory = await buildOpeningLocationHistory(payload);

  const session = await mongoose.startSession();
  let item;
  let isNewItem = false;
  try {
    await session.withTransaction(async () => {
      const existing = await Item.findOne({ groupKey, trackingType: 'Batch', isArchived: { $ne: true } }).session(session);
      if (existing) {
        existing.purchaseBatches.push(batch);
        existing.quantity = existing.purchaseBatches.reduce((sum, b) => sum + b.remainingQuantity, 0);
        existing.updatedBy = req.user._id;
        // Defensive - backs the proposed unique index (see Item.js's
        // groupKeyActive comment). An existing active grouped item should
        // already have this set (by this same code path, or by restore -
        // see restoreItem below), but setting it again here is a no-op
        // when already true and self-heals any legacy grouped item that
        // predates this sentinel field.
        existing.groupKeyActive = true;
        await existing.save({ session });
        item = existing;
        return;
      }

      isNewItem = true;
      const created = await Item.create(
        [
          {
            ...payload,
            itemId,
            groupKey,
            groupKeyActive: true,
            quantity,
            purchaseBatches: [batch],
            locationHistory,
            statusHistory: [{ to: 'Available for Sale', changedBy: req.user._id, changedByName: req.user.name, remarks: 'Item created' }],
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      item = created[0];
    });
  } catch (err) {
    if (err.code === 11000) {
      // A concurrent request won the race to create this exact group first
      // (only possible once the proposed unique index exists) - fall back
      // to appending this batch to whatever that request just created,
      // rather than failing outright.
      const existing = await Item.findOne({ groupKey, trackingType: 'Batch', isArchived: { $ne: true } });
      if (!existing) throw err;
      existing.purchaseBatches.push(batch);
      existing.quantity = existing.purchaseBatches.reduce((sum, b) => sum + b.remainingQuantity, 0);
      existing.updatedBy = req.user._id;
      existing.groupKeyActive = true;
      await existing.save();
      item = existing;
    } else {
      throw err;
    }
  } finally {
    await session.endSession();
  }

  if (isNewItem) {
    await finalizeNewItem(item, req);
  } else {
    await recordAudit({
      entityType: 'Item',
      entityId: item._id,
      action: 'BATCH_ADDED',
      user: req.user,
      toValue: { batchId, quantity, unitCost: batch.unitCost, newTotalQuantity: item.quantity },
    });
  }

  res.status(201).json({ success: true, data: item });
}

const createItem = asyncHandler(async (req, res) => {
  sanitizeFileRefs(req.body, ITEM_FILE_FIELDS, null, req.user);
  sanitizeSingleFileRef(req.body, 'mainPhoto', 'items', null, req.user);
  const payload = pickItemCreateFields(req.body);
  // The item now starts 'Available for Sale' immediately (no separate
  // Handover Pending/Received step), so it is effectively received at
  // creation time too - default receivedDate here exactly as changeStatus
  // already did for the (now-skipped) 'Received' transition, so it is
  // never left unset for a new item.
  if (!payload.receivedDate) payload.receivedDate = new Date();

  if (payload.trackingType === 'Batch') {
    return createOrAppendBatchItem(req, res, payload);
  }
  return createSerializedItem(req, res, payload);
});

const getItem = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.params.id)
    .populate('owner')
    .populate('currentLocation')
    .populate('locationHistory.location')
    .populate('statusHistory.changedBy', 'name role');
  if (!item) throw ApiError.notFound('Item not found');
  res.json({ success: true, data: item });
});

const updateItem = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) throw ApiError.notFound('Item not found');
  const before = item.toObject();

  const immutable = [
    'itemId', 'status', 'statusHistory', 'locationHistory', 'qrCodeUrl', 'qrCodePublicId',
    // Phase D-1A: generic update can never bypass the dedicated, audited,
    // mandatory-reason archiveItem/restoreItem actions below.
    'isArchived', 'archivedAt', 'archivedBy', 'archiveReason', 'restoredAt', 'restoredBy', 'restoreReason',
    // Phase INV-B: groupKey/purchaseBatches are structural fields managed
    // exclusively by createItem's atomic append-or-create logic above - a
    // direct PUT here could never safely append a batch (no transaction,
    // no quantity resynchronization) and must never be allowed to
    // overwrite the batch history outright. `quantity` is deliberately NOT
    // added here - it remains freely editable via this generic endpoint
    // exactly as it already was before this phase (a pre-existing
    // behavior, not something INV-B was asked to change); doing so for a
    // 'Batch' item with purchaseBatches will desynchronize it from the
    // true batch total until the next batch-triggering event recomputes
    // it - see the INV-B final report's limitations.
    // Phase INV-E: groupKeyActive is the sentinel backing the proposed
    // partial-unique-index design (see Item.js) and the restoreItem
    // conflict check - it must only ever be flipped by archiveItem/
    // restoreItem's own transaction-wrapped logic, never by a direct PUT,
    // or the sentinel's integrity (and restoreItem's conflict detection)
    // could be corrupted.
    'groupKey', 'groupKeyActive', 'purchaseBatches',
  ];
  sanitizeFileRefs(req.body, ITEM_FILE_FIELDS, item, req.user);
  sanitizeSingleFileRef(req.body, 'mainPhoto', 'items', item, req.user);
  // Final Change Phase, Change 3: this route has no express-validator
  // chain at all (pre-existing, not introduced here), so the whole-rupee
  // check for these directly user-entered Rupee fields is made inline.
  for (const [field, label] of [['purchaseCost', 'Purchase cost'], ['estimatedResaleValue', 'Estimated resale value'], ['mrp', 'MRP'], ['hrMartPrice', 'HR Mart Price']]) {
    if (req.body[field] !== undefined && !isWholeRupee(req.body[field])) {
      throw ApiError.badRequest(`${label} must be a whole Rupee amount (no decimal places).`);
    }
  }
  for (const key of Object.keys(req.body)) {
    if (!immutable.includes(key)) item[key] = req.body[key];
  }
  item.updatedBy = req.user._id;
  await item.save();

  await recordAudit({ entityType: 'Item', entityId: item._id, action: 'UPDATE', user: req.user, fromValue: before, toValue: item.toObject() });
  res.json({ success: true, data: item });
});

// Phase D-1A: extended to require a mandatory reason and record archive
// metadata, and wrapped in a transaction so the flag flip and its audit
// entry commit or roll back together. The field itself (isArchived) is
// unchanged - not renamed, not replaced - only the metadata around it and
// the reason requirement are new.
const archiveItem = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to archive this item.');

  const session = await mongoose.startSession();
  let archived;
  try {
    await session.withTransaction(async () => {
      const item = await Item.findById(req.params.id).session(session);
      if (!item) throw ApiError.notFound('Item not found');
      if (item.isArchived) throw ApiError.conflict('This item is already archived.');

      item.isArchived = true;
      item.archivedAt = new Date();
      item.archivedBy = req.user._id;
      item.archiveReason = reason;
      // Backs the proposed unique index on groupKey (see Item.js's
      // groupKeyActive comment) - explicitly `= undefined`, never `false`,
      // the same proven technique agentCommissionController.reverseCommission
      // already uses, which Mongoose translates into a real $unset. Only
      // meaningful for a 'Batch'-tracked grouped item; a no-op for any
      // other item, which never had this field set in the first place.
      if (item.groupKey) item.groupKeyActive = undefined;
      await item.save({ session });

      await recordAudit({
        entityType: 'Item',
        entityId: item._id,
        action: 'ARCHIVE',
        user: req.user,
        remarks: reason,
        session,
      });
      archived = item;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: archived, message: 'Item archived' });
});

const restoreItem = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to restore this item.');

  const session = await mongoose.startSession();
  let restored;
  try {
    await session.withTransaction(async () => {
      const item = await Item.findById(req.params.id).session(session);
      if (!item) throw ApiError.notFound('Item not found');
      if (!item.isArchived) throw ApiError.conflict('This item is not archived.');

      // Phase INV-B follow-up: approved design - restoring a grouped
      // 'Batch' item must never silently create two active items sharing
      // the same groupKey (the exact collision the proposed unique index
      // would also reject, but caught here first with a clear message
      // identifying the conflicting item, rather than surfacing a raw
      // duplicate-key error). Per the approved decision, items and their
      // purchase batch histories are NEVER automatically merged - this
      // blocks the restore outright and leaves both items exactly as they
      // are, for a human to resolve.
      if (item.groupKey) {
        const conflict = await Item.findOne({ groupKey: item.groupKey, groupKeyActive: true, _id: { $ne: item._id } }).session(session);
        if (conflict) {
          throw new ApiError(
            409,
            `Cannot restore this item - an active item (${conflict.itemId}) already represents this exact grouped inventory entry (same owner, name, category, brand, size and condition). Archive or resolve that item first, or restore this one only after that conflict no longer exists.`,
            { conflictingItemId: conflict.itemId, conflictingItemObjectId: String(conflict._id) }
          );
        }
      }

      item.isArchived = false;
      item.restoredAt = new Date();
      item.restoredBy = req.user._id;
      item.restoreReason = reason;
      if (item.groupKey) item.groupKeyActive = true;
      await item.save({ session });

      await recordAudit({
        entityType: 'Item',
        entityId: item._id,
        action: 'RESTORE',
        user: req.user,
        remarks: reason,
        session,
      });
      restored = item;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: restored });
});

// Final Change Phase, Change 4 (narrowed by Change 5, further narrowed by
// Change 6): permanently deletes an Item once nothing but Expense history
// references it - archiveItem/restoreItem are left completely intact for
// every item that has any OTHER kind of history (sale, invoice, dispatch,
// inquiry, etc.); those 12 dependency types remain unconditional 409
// blocks, exactly as before, since none of them has a safe
// historical-integrity-preserving resolution approved for this feature.
//
// Change 5: Expense is deliberately NOT in the blocking list below. An
// Expense is pure cost history - it never drives stock quantity, status,
// or any other live state (unlike every other dependency here).
//
// Change 6: narrows Change 5 for exactly one category. A Refurbishment-
// category Expense on this item is now permanently DELETED (never
// snapshotted) when safe to do so; every OTHER category on the same item
// keeps Change 5's itemSnapshot preservation unchanged. Why deleting a
// Refurbishment expense is safe: the Refurbishment MODEL (the job record,
// still an unconditional 409 block above) is never deleted or archived
// anywhere in this codebase (refurbishmentRoutes.js has no delete route),
// so if a real refurbishment job had ever run on this item, that document
// would still exist and assertNoDependents above would already have
// blocked this request. By the time execution reaches this point, this
// item provably has zero Refurbishment job records - so any Expense with
// category 'Refurbishment' found here can only be a manually-entered cost
// line (refurbishmentController.completeJob's own Expense.create would
// imply a still-existing, still-blocking job). It is still re-validated
// for payment/accounting safety below rather than trusted on that
// invariant alone - Expense carries no inbound FK from anywhere else in
// this codebase (grep-confirmed: nothing else holds `ref: 'Expense'`), so
// "financial dependency" here means the Expense's own recorded
// payment/accounting state, not another collection referencing it.
// Bug fix (Item Permanent Delete dependency audit): the dependency list
// below used to check only the legacy singular `item` field on
// SaleProposal/Invoice/Settlement/AgentCommission - completely blind to a
// multi-item Owner-consolidated SaleProposal (`items[]`), a Multi-Owner
// Combined Invoice (`lineItems[].item`), a group Settlement
// (`items[].item`, with the singular `item` left unset), or any item
// beyond the first in a group AgentCommission (`items[]`, with the
// singular `item` set only to the first). An item sold only through a
// Combined Invoice could previously be permanently deleted while a fully
// live Combined Invoice/group SaleProposal still referenced it. Every
// `filter()` below mirrors the exact shape each model's own controller
// actually writes (see createCombinedInvoice/createSettlement/
// calculateGroupCommission) - never the narrower single-field check alone.
//
// StockAllocation is no longer in the same unconditional list - it is now
// status-aware: only an 'Active' row (a genuinely live, untouched
// allocation) blocks deletion, expressed here as a `filter()` scoped to
// that one status, so it still composes into the same one-shot combined
// error message as every other check. A 'Reversed' row never blocks by
// itself; it is cleaned up afterward, once every check above has already
// confirmed there is no live reference left to it from any shape. This
// deliberately mirrors deleteProposal's own existing precedent (its
// cleanup permanently deletes every StockAllocation row for a proposal
// once that proposal itself is gone) rather than StockAllocation.js's
// general "never deleted in place" comment, which already has that one
// documented exception - this is the second, analogous one: once the
// ITEM itself is gone, a Reversed row's historical value is already fully
// captured by AuditLog, so nothing of value is lost.
//
// The entire check-then-mutate flow now runs inside one transaction
// (previously the dependency checks and the Expense/Refurbishment reads
// ran outside any session at all) - closing the same TOCTOU gap
// deleteInvoice/deleteProposal were already fixed for, and making the new
// StockAllocation cleanup atomic with the item's own deletion.
const deleteItem = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this item.');

  const session = await mongoose.startSession();
  let deletedRefurbishmentCount = 0;
  let snapshottedExpenseCount = 0;
  let deletedAllocationCount = 0;
  let item;
  try {
    await session.withTransaction(async () => {
      item = await Item.findById(req.params.id).session(session);
      if (!item) throw ApiError.notFound('Item not found');

      await assertNoDependents(item._id, [
        { model: SaleProposal, label: 'sale proposal(s)', filter: (id) => ({ $or: [{ item: id }, { 'items.item': id }] }) },
        { model: Invoice, label: 'invoice(s)/quotation(s)', filter: (id) => ({ $or: [{ item: id }, { 'lineItems.item': id }] }) },
        { model: StockAllocation, label: 'active stock allocation record(s)', filter: (id) => ({ item: id, status: 'Active' }) },
        { model: Refurbishment, field: 'item', label: 'refurbishment job(s)' },
        { model: SalesInquiry, field: 'item', label: 'sales inquiry(ies) linked to this item' },
        { model: SalesInquiry, field: 'matchedItem', label: 'sales inquiry(ies) matched to this item' },
        { model: BuyerEnquiry, field: 'item', label: 'buyer inquiry(ies) linked to this item' },
        { model: StockAvailabilityAlert, field: 'item', label: 'stock availability alert(s)' },
        { model: AgentCommission, label: 'agent commission record(s)', filter: (id) => ({ $or: [{ item: id }, { items: id }] }) },
        { model: Dispatch, field: 'item', label: 'dispatch record(s)' },
        { model: Settlement, label: 'settlement record(s)', filter: (id) => ({ $or: [{ item: id }, { 'items.item': id }] }) },
        { model: Payment, field: 'item', label: 'payment record(s)' },
      ], { entityLabel: 'item', session });

      const allExpenses = await Expense.find({ item: item._id }).session(session);
      const refurbishmentExpenses = allExpenses.filter((e) => e.category === 'Refurbishment');
      const otherExpenses = allExpenses.filter((e) => e.category !== 'Refurbishment');

      // Validated before any write happens, same as every dependency
      // check above - nothing is deleted or modified if this throws
      // (session.withTransaction rolls back the whole attempt).
      const unsafe = refurbishmentExpenses.find((e) => e.isSystemGenerated || e.paymentStatus !== 'Unpaid');
      if (unsafe) {
        throw ApiError.conflict(
          `This item cannot be deleted - its Refurbishment expense of Rs.${unsafe.amount} has a recorded payment/accounting status ('${unsafe.paymentStatus}'${unsafe.isSystemGenerated ? ', system-generated' : ''}) and cannot be safely removed. Resolve or reverse that payment first.`
        );
      }

      if (refurbishmentExpenses.length > 0) {
        const { deletedCount } = await Expense.deleteMany(
          { _id: { $in: refurbishmentExpenses.map((e) => e._id) } },
          { session }
        );
        deletedRefurbishmentCount = deletedCount;
      }

      if (otherExpenses.length > 0) {
        const { modifiedCount } = await Expense.updateMany(
          { _id: { $in: otherExpenses.map((e) => e._id) } },
          {
            $set: {
              itemSnapshot: {
                itemId: item.itemId,
                name: item.name,
                category: item.category,
                brand: item.brand,
                owner: item.owner,
              },
            },
          },
          { session }
        );
        snapshottedExpenseCount = modifiedCount;
      }

      // Every check above has already confirmed zero live references to
      // this item from any shape - any StockAllocation row still found
      // here is guaranteed to be 'Reversed' (the 'Active' case was
      // already blocked above) and ownerless. Never reverses anything
      // itself (requirement: Item deletion must never auto-reverse an
      // Active allocation) - this only ever removes rows already in their
      // terminal 'Reversed' state.
      const { deletedCount: allocationDeletedCount } = await StockAllocation.deleteMany(
        { item: item._id, status: 'Reversed' },
        { session }
      );
      deletedAllocationCount = allocationDeletedCount;

      await item.deleteOne({ session });

      const remarkParts = [reason];
      if (deletedRefurbishmentCount > 0) remarkParts.push(`${deletedRefurbishmentCount} refurbishment expense(s) permanently deleted`);
      if (snapshottedExpenseCount > 0) remarkParts.push(`${snapshottedExpenseCount} expense record(s) preserved via snapshot`);
      if (deletedAllocationCount > 0) remarkParts.push(`${deletedAllocationCount} historical (Reversed) stock allocation record(s) permanently deleted`);
      await recordAudit({
        entityType: 'Item',
        entityId: item._id,
        action: 'DELETE',
        user: req.user,
        remarks: remarkParts.length > 1 ? `${remarkParts[0]} (${remarkParts.slice(1).join(', ')})` : reason,
        toValue: { itemId: item.itemId, name: item.name },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  res.json({ success: true, message: 'Item deleted' });
});

// Validates and applies a status transition, recording who/when in both
// Item.statusHistory and the global immutable AuditLog.
const changeStatus = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) throw ApiError.notFound('Item not found');

  const { status: targetStatus, remarks } = req.body;
  if (!ITEM_STATUS.includes(targetStatus)) throw ApiError.badRequest('Unknown status value');

  if (!isTransitionAllowed(item.status, targetStatus, req.user.role)) {
    throw ApiError.badRequest(
      `Cannot move item from '${item.status}' to '${targetStatus}'. Allowed next steps: ${
        (ITEM_STATUS_TRANSITIONS[item.status] || []).join(', ') || 'none'
      }`
    );
  }

  const from = item.status;
  item.status = targetStatus;
  item.statusHistory.push({ from, to: targetStatus, changedBy: req.user._id, changedByName: req.user.name, remarks });

  if (targetStatus === 'Received' && !item.receivedDate) item.receivedDate = new Date();
  if (targetStatus === 'Dispatched') item.dispatchedDate = new Date();

  await item.save();
  await recordAudit({ entityType: 'Item', entityId: item._id, action: 'STATUS_CHANGE', user: req.user, fromValue: from, toValue: targetStatus, remarks });

  // Lead-to-Stock Availability Alert trigger: any transition INTO
  // 'Available for Sale' (new stock or stock returning to the pool).
  // Transitions AWAY from it never trigger matching.
  if (targetStatus === 'Available for Sale') {
    await stockMatchService.triggerStockRecheck(item._id);
  }

  res.json({ success: true, data: item });
});

// Moves an item to a new warehouse location, closing out the previous
// locationHistory entry so rental billing is correctly apportioned.
const moveLocation = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) throw ApiError.notFound('Item not found');
  const { locationId, areaSqFt } = req.body;
  const location = await WarehouseLocation.findById(locationId);
  if (!location) throw ApiError.badRequest('Invalid warehouse location');

  const now = new Date();
  const open = item.locationHistory.find((l) => !l.endDate);
  if (open) open.endDate = now;

  const rate = location.ratePerSqFtPerMonth ?? (await Settings.getSettings()).defaultRatePerSqFtPerMonth;
  item.locationHistory.push({
    location: location._id,
    areaSqFt: areaSqFt || location.areaSqFt,
    ratePerSqFtPerMonth: rate,
    startDate: now,
  });
  item.currentLocation = location._id;
  item.storageAreaSqFt = areaSqFt || location.areaSqFt;
  await item.save();

  await recordAudit({ entityType: 'Item', entityId: item._id, action: 'LOCATION_CHANGE', user: req.user, toValue: location.code });
  res.json({ success: true, data: item });
});

const addMedia = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) throw ApiError.notFound('Item not found');
  if (!req.files || req.files.length === 0) throw ApiError.badRequest('No files uploaded');
  const target = req.body.target === 'documents' ? 'documents' : 'photos';
  item[target].push(...mapUploadedFiles(req.files, req.user._id, req.body.label));
  await item.save();
  res.status(201).json({ success: true, data: item });
});

const removeMedia = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) throw ApiError.notFound('Item not found');
  item.photos = item.photos.filter((p) => String(p._id) !== req.params.fileId);
  item.documents = item.documents.filter((p) => String(p._id) !== req.params.fileId);
  await item.save();
  res.json({ success: true, data: item });
});

const getCostSheet = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.params.id);
  if (!item) throw ApiError.notFound('Item not found');
  const sheet = await getItemCostSheet(item);
  res.json({ success: true, data: sheet });
});

const getHistory = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.params.id)
    .populate('statusHistory.changedBy', 'name role')
    .populate('locationHistory.location', 'code zone');
  if (!item) throw ApiError.notFound('Item not found');
  res.json({ success: true, data: { statusHistory: item.statusHistory, locationHistory: item.locationHistory } });
});

// Live per-status counts for the Inventory List's status tabs (Professional
// Inventory Status Filtering change). Respects the same isArchived/
// includeArchived rule as the list itself, so a tab's badge always matches
// what clicking it will actually return - deliberately independent of the
// list's other active filters (search/owner/location) and of
// excludeCompleted, same as a folder count in an email client.
const getStatusCounts = asyncHandler(async (req, res) => {
  const archivedMatch = req.query.includeArchived === 'true' ? {} : { isArchived: { $ne: true } };
  const rows = await Item.aggregate([{ $match: archivedMatch }, { $group: { _id: '$status', count: { $sum: 1 } } }]);
  const byStatus = Object.fromEntries(rows.map((r) => [r._id, r.count]));
  const counts = Object.fromEntries(ITEM_STATUS.map((s) => [s, byStatus[s] || 0]));
  res.json({ success: true, data: { all: rows.reduce((sum, r) => sum + r.count, 0), ...counts } });
});

// Inventory list as a PDF: the same filters and order as the list (all
// matching items, not just one page), with the list's and former CSV export's columns.
const exportPdf = asyncHandler(async (req, res) => {
  const filter = await buildItemFilter(req.query);
  await assertPdfRowLimit(Item, filter);
  const items = await Item.find(filter)
    .populate('owner', 'customerId name businessName')
    .populate('currentLocation', 'code zone')
    .sort({ createdAt: -1 });

  const filters = [];
  if (req.query.ids !== undefined) {
    filters.push({ label: 'Selected items', value: items.length === 1 ? items[0].itemId : `${items.length} selected` });
  }
  if (req.query.search) filters.push({ label: 'Search', value: `"${req.query.search}"` });
  if (req.query.status) filters.push({ label: 'Status', value: req.query.status });
  if (req.query.category) filters.push({ label: 'Category', value: req.query.category });
  if (req.query.owner) {
    const owner = await Customer.findById(req.query.owner, 'name businessName');
    filters.push({ label: 'Owner', value: owner ? owner.businessName || owner.name : req.query.owner });
  }
  if (req.query.currentLocation) {
    const location = await WarehouseLocation.findById(req.query.currentLocation, 'code');
    filters.push({ label: 'Location', value: location ? location.code : req.query.currentLocation });
  }
  if (req.query.includeArchived === 'true') filters.push({ label: 'Archived items', value: 'Included' });

  const sum = (pick) => items.reduce((s, i) => s + (pick(i) || 0), 0);
  const settings = await Settings.getSettings();
  await generateTablePdf(res, {
    title: 'Inventory',
    filenameBase: 'inventory',
    settings,
    filters,
    columns: [
      { key: 'itemId', label: 'Item ID', minWidth: 55 },
      { key: 'name', label: 'Name', weight: 2.4, minWidth: 95 },
      { key: 'sku', label: 'SKU', minWidth: 50 },
      { key: 'category', label: 'Category', weight: 1.2, minWidth: 60 },
      { key: 'owner', label: 'Owner', weight: 1.8, minWidth: 80 },
      { key: 'status', label: 'Status', weight: 1.2, minWidth: 65 },
      { key: 'location', label: 'Location', minWidth: 55 },
      { key: 'condition', label: 'Condition', minWidth: 55 },
      { key: 'receivedDate', label: 'Received', minWidth: 60 },
      { key: 'purchaseCost', label: 'Purchase Cost', weight: 1.3, minWidth: 70, align: 'right' },
      { key: 'resaleValue', label: 'Est. Resale Value', weight: 1.3, minWidth: 70, align: 'right' },
    ],
    rows: items.map((i) => ({
      itemId: i.itemId,
      name: i.name,
      sku: i.sku || '-',
      category: i.category,
      owner: i.owner ? i.owner.businessName || i.owner.name : '-',
      status: i.status,
      location: i.currentLocation?.code || '-',
      condition: i.condition || '-',
      receivedDate: formatDateIST(i.receivedDate),
      purchaseCost: formatINR(i.purchaseCost),
      resaleValue: i.estimatedResaleValue == null ? '-' : formatINR(i.estimatedResaleValue),
    })),
    totalsRow: {
      itemId: 'Total',
      purchaseCost: formatINR(sum((i) => i.purchaseCost)),
      resaleValue: formatINR(sum((i) => i.estimatedResaleValue)),
    },
    summary: [{ label: 'Items', value: String(items.length) }],
  });
});

module.exports = {
  listItems,
  getStatusCounts,
  createItem,
  getItem,
  updateItem,
  archiveItem,
  restoreItem,
  deleteItem,
  changeStatus,
  moveLocation,
  addMedia,
  removeMedia,
  getCostSheet,
  getHistory,
  exportPdf,
};
