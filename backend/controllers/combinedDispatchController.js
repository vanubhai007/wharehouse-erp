const mongoose = require('mongoose');
const CombinedDispatch = require('../models/CombinedDispatch');
const Dispatch = require('../models/Dispatch');
const Invoice = require('../models/Invoice');
const SaleProposal = require('../models/SaleProposal');
const Item = require('../models/Item');
const Buyer = require('../models/Buyer');
const Expense = require('../models/Expense');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { generateYearlyId } = require('../utils/idGenerator');
const { events } = require('../services/notificationService');

// Every distinct SaleProposal an Invoice is linked to - the plural
// `saleProposals` array for a Multi-Owner Combined Invoice, or the
// singular legacy `saleProposal` field for an ordinary invoice. Mirrors
// paymentAllocationController's own identical helper - duplicated here
// deliberately rather than shared, so Phase 6 never risks touching
// Phase 4's own file (explicit "do not change Payment Allocation
// behavior" scope rule).
function invoiceProposalIds(invoice) {
  const ids = new Set();
  if (invoice.saleProposal) ids.add(String(invoice.saleProposal));
  for (const id of invoice.saleProposals || []) ids.add(String(id));
  return [...ids];
}

// Every (proposal, item, quantity) triple a Combined Dispatch must cover -
// one entry per Invoice line, using that line's own saleProposal (for a
// Combined Invoice, Phase 2) or the invoice's single legacy saleProposal
// (for an ordinary invoice, where no line carries its own tag at all).
function invoiceDispatchLines(invoice) {
  const taggedLines = (invoice.lineItems || []).filter((li) => li.saleProposal);
  if (taggedLines.length > 0) {
    return taggedLines.map((li) => ({ saleProposal: li.saleProposal, item: li.item, quantity: li.quantity }));
  }
  // Legacy single-line invoice: one line, the invoice's own top-level
  // item/saleProposal/quantity - identical to what createDispatch already
  // reads today.
  return [{ saleProposal: invoice.saleProposal, item: invoice.item, quantity: invoice.quantity || 1 }];
}

const listCombinedDispatches = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.invoice) filter.invoice = req.query.invoice;
  const dispatches = await CombinedDispatch.find(filter)
    .populate('buyer', 'buyerId name businessName')
    .populate('invoice', 'invoiceNumber grandTotal')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: dispatches });
});

const getCombinedDispatch = asyncHandler(async (req, res) => {
  const dispatch = await CombinedDispatch.findById(req.params.id)
    .populate('buyer')
    .populate('invoice')
    .populate({ path: 'dispatches', populate: [{ path: 'item', select: 'itemId name owner' }, { path: 'saleProposal', select: 'proposalNumber owner' }] });
  if (!dispatch) throw ApiError.notFound('Combined dispatch not found');
  res.json({ success: true, data: dispatch });
});

// One Master Dispatch per eligible Combined Invoice, covering every Item
// across every Owner SaleProposal linked to it - internally creates one
// ordinary Dispatch per (SaleProposal, Item) line, reusing
// dispatchController.createDispatch's own validation/creation shape
// exactly (never calling that function directly, to keep this phase from
// touching it at all - see its own file for why). Stock is never touched
// here, exactly like the ordinary Dispatch model it wraps.
const createCombinedDispatch = asyncHandler(async (req, res) => {
  if (!req.body.deliveryAddress?.trim()) throw ApiError.badRequest('Delivery address is required.');

  const session = await mongoose.startSession();
  let combined;
  try {
    await session.withTransaction(async () => {
      const invoice = await Invoice.findById(req.body.invoice).session(session);
      if (!invoice) throw ApiError.badRequest('Invalid invoice');
      if (invoice.type !== 'Invoice' || invoice.status !== 'Active') {
        throw ApiError.conflict(`Dispatch requires an active, invoiced sale (current invoice status: '${invoice.status}', type: '${invoice.type}')`);
      }

      const existingCombined = await CombinedDispatch.findOne({ invoice: invoice._id }).session(session);
      if (existingCombined) {
        combined = existingCombined;
        return; // idempotent - a second request for the same invoice returns the existing one, never a duplicate
      }

      const lines = invoiceDispatchLines(invoice);
      const dispatchIds = [];
      const settings = await Settings.getSettings();

      for (const line of lines) {
        const proposal = await SaleProposal.findById(line.saleProposal).session(session);
        if (!proposal) throw ApiError.badRequest(`Invalid sale proposal on this invoice: ${line.saleProposal}`);
        if (proposal.status !== 'Converted') {
          throw ApiError.forbidden(`Dispatch cannot be created until every sale on this invoice is approved and invoiced (proposal '${proposal.proposalNumber}' is '${proposal.status}')`);
        }
        const item = await Item.findById(line.item).session(session);
        if (!item) throw ApiError.badRequest(`Invalid item on this invoice: ${line.item}`);

        // Validate ownership consistency - this exact item must genuinely
        // belong to this exact proposal's own item-group, never a
        // mismatched line smuggled in by a stale/tampered request. For a
        // multi-item proposal, checked against its `items[]`; for a
        // legacy proposal, against its own singular `item`.
        const belongsToProposal = Array.isArray(proposal.items) && proposal.items.length > 0
          ? proposal.items.some((e) => String(e.item) === String(item._id))
          : String(proposal.item) === String(item._id);
        if (!belongsToProposal) {
          throw ApiError.conflict(`Item ${item.itemId} is not part of sale proposal ${proposal.proposalNumber} - refusing to dispatch a mismatched line.`);
        }

        // Prevent the same Item quantity from being dispatched twice -
        // scoped to (saleProposal, item), not just saleProposal, so a
        // multi-item proposal correctly gets one Dispatch per item while
        // a legacy proposal (which only ever has one item) behaves
        // identically to today's plain {saleProposal} dedupe check.
        const existingDispatch = await Dispatch.findOne({ saleProposal: proposal._id, item: item._id }).session(session);
        if (existingDispatch) {
          dispatchIds.push(existingDispatch._id);
          continue;
        }

        const dispatchNumber = await generateYearlyId(settings.dispatchNotePrefix, 'dispatch');
        const [createdDispatch] = await Dispatch.create(
          [
            {
              dispatchNumber,
              item: item._id,
              saleProposal: proposal._id,
              quantity: line.quantity,
              buyer: invoice.buyer,
              deliveryAddress: req.body.deliveryAddress,
              deliveryContactName: req.body.deliveryContactName,
              deliveryContactPhone: req.body.deliveryContactPhone,
              transporterName: req.body.transporterName,
              trackingReference: req.body.trackingReference,
              scheduledDate: req.body.scheduledDate,
              createdBy: req.user._id,
            },
          ],
          { session }
        );
        dispatchIds.push(createdDispatch._id);

        // Exactly the same conditional item-status flip createDispatch
        // already applies for its one item.
        if (item.status === 'Sold') {
          const from = item.status;
          item.status = 'Dispatch Pending';
          item.statusHistory.push({ from, to: 'Dispatch Pending', changedBy: req.user._id, changedByName: req.user.name, remarks: `Combined Dispatch created (invoice ${invoice.invoiceNumber})` });
          await item.save({ session });
        }

        await recordAudit({ entityType: 'Dispatch', entityId: createdDispatch._id, action: 'CREATE', user: req.user, toValue: { combined: true, saleProposal: String(proposal._id) }, session });
      }

      const combinedDispatchNumber = await generateYearlyId('CD-', 'combinedDispatch');
      const [createdCombined] = await CombinedDispatch.create(
        [
          {
            dispatchNumber: combinedDispatchNumber,
            invoice: invoice._id,
            buyer: invoice.buyer,
            dispatches: dispatchIds,
            deliveryAddress: req.body.deliveryAddress,
            deliveryContactName: req.body.deliveryContactName,
            deliveryContactPhone: req.body.deliveryContactPhone,
            transporterName: req.body.transporterName,
            trackingReference: req.body.trackingReference,
            scheduledDate: req.body.scheduledDate,
            createdBy: req.user._id,
          },
        ],
        { session }
      );
      combined = createdCombined;

      await recordAudit({ entityType: 'CombinedDispatch', entityId: combined._id, action: 'CREATE', user: req.user, toValue: { invoice: String(invoice._id), lineCount: lines.length }, session });
    });
  } finally {
    await session.endSession();
  }

  res.status(201).json({ success: true, data: combined });
});

const updateCombinedDispatch = asyncHandler(async (req, res) => {
  const dispatch = await CombinedDispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Combined dispatch not found');
  const { transporterName, trackingReference, scheduledDate, deliveryContactName, deliveryContactPhone, notes } = req.body;
  if (transporterName !== undefined) dispatch.transporterName = transporterName;
  if (trackingReference !== undefined) dispatch.trackingReference = trackingReference;
  if (scheduledDate !== undefined) dispatch.scheduledDate = scheduledDate;
  if (deliveryContactName !== undefined) dispatch.deliveryContactName = deliveryContactName;
  if (deliveryContactPhone !== undefined) dispatch.deliveryContactPhone = deliveryContactPhone;
  if (notes !== undefined) dispatch.notes = notes;
  await dispatch.save();
  res.json({ success: true, data: dispatch });
});

const scheduleCombinedDispatch = asyncHandler(async (req, res) => {
  const dispatch = await CombinedDispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Combined dispatch not found');
  if (dispatch.status !== 'Pending') {
    throw ApiError.conflict(`Only a 'Pending' dispatch can be scheduled (current status: '${dispatch.status}')`);
  }
  dispatch.status = 'Scheduled';
  if (req.body.scheduledDate !== undefined) dispatch.scheduledDate = req.body.scheduledDate;
  if (req.body.transporterName !== undefined) dispatch.transporterName = req.body.transporterName;
  if (req.body.trackingReference !== undefined) dispatch.trackingReference = req.body.trackingReference;
  await dispatch.save();

  await Dispatch.updateMany(
    { _id: { $in: dispatch.dispatches }, status: 'Pending' },
    { $set: { status: 'Scheduled', scheduledDate: dispatch.scheduledDate, transporterName: dispatch.transporterName, trackingReference: dispatch.trackingReference } }
  );

  await recordAudit({ entityType: 'CombinedDispatch', entityId: dispatch._id, action: 'SCHEDULE', user: req.user });
  res.json({ success: true, data: dispatch });
});

// Cascades markDispatched's exact per-item logic (status flip, Expense
// creation for outbound logistics) to every underlying ordinary Dispatch
// - the combined shipment's one total logistics cost is split across
// them proportionally by quantity (see CombinedDispatch.js's own comment
// on why - Expense.item is required, so the total needs a basis to split
// on; this is the simplest defensible one, not a precision claim).
const markCombinedDispatched = asyncHandler(async (req, res) => {
  const session = await mongoose.startSession();
  let combined;
  try {
    await session.withTransaction(async () => {
      const fresh = await CombinedDispatch.findById(req.params.id).session(session);
      if (!fresh) throw ApiError.notFound('Combined dispatch not found');
      if (fresh.status !== 'Pending' && fresh.status !== 'Scheduled') {
        throw ApiError.conflict(`Cannot mark dispatched from status '${fresh.status}'`);
      }

      const underlying = await Dispatch.find({ _id: { $in: fresh.dispatches } }).session(session);
      const totalQuantity = underlying.reduce((s, d) => s + d.quantity, 0) || 1;
      const totalLogisticsCost = req.body.outboundLogisticsCost !== undefined ? Number(req.body.outboundLogisticsCost) : 0;
      if (req.body.outboundLogisticsCost !== undefined && (!(totalLogisticsCost >= 0) || !Number.isInteger(totalLogisticsCost))) {
        throw ApiError.badRequest('Outbound logistics cost must be a non-negative whole Rupee amount (no decimal places).');
      }

      fresh.status = 'Dispatched';
      fresh.dispatchedDate = new Date();
      if (totalLogisticsCost > 0) fresh.outboundLogisticsCost = totalLogisticsCost;
      if (req.body.transporterName) fresh.transporterName = req.body.transporterName;
      if (req.body.trackingReference) fresh.trackingReference = req.body.trackingReference;
      await fresh.save({ session });

      for (const d of underlying) {
        if (d.status !== 'Pending' && d.status !== 'Scheduled') continue; // already dispatched individually - leave as-is
        const share = Math.round((totalLogisticsCost * (d.quantity / totalQuantity)) * 100) / 100;

        d.status = 'Dispatched';
        d.dispatchedDate = fresh.dispatchedDate;
        if (share > 0) d.outboundLogisticsCost = share;
        if (req.body.transporterName) d.transporterName = req.body.transporterName;
        if (req.body.trackingReference) d.trackingReference = req.body.trackingReference;
        await d.save({ session });

        if (share > 0) {
          await Expense.create(
            [
              {
                item: d.item,
                category: 'Outbound Logistics',
                amount: share,
                date: d.dispatchedDate,
                vendor: d.transporterName,
                notes: `Combined Dispatch ${fresh.dispatchNumber}`,
                dedupeKey: `dispatch:${d._id}`,
                createdBy: req.user._id,
              },
            ],
            { session }
          );
        }

        const item = await Item.findById(d.item).session(session);
        // Same guard as the existing single-item markDispatched - a
        // Batch item is a shared pool, never flipped wholesale for one
        // sale's dispatch.
        if (item && item.trackingType !== 'Batch') {
          const from = item.status;
          item.status = 'Dispatched';
          item.dispatchedDate = d.dispatchedDate;
          item.statusHistory.push({ from, to: 'Dispatched', changedBy: req.user._id, changedByName: req.user.name, remarks: `Combined Dispatch ${fresh.dispatchNumber}` });
          await item.save({ session });
        }
      }

      combined = fresh;
      await recordAudit({ entityType: 'CombinedDispatch', entityId: combined._id, action: 'DISPATCHED', user: req.user, session });
    });
  } finally {
    await session.endSession();
  }

  const buyer = await Buyer.findById(combined.buyer);
  events.dispatchScheduled(combined, buyer).catch(() => {});

  res.json({ success: true, data: combined });
});

const confirmCombinedDelivery = asyncHandler(async (req, res) => {
  const session = await mongoose.startSession();
  let combined;
  try {
    await session.withTransaction(async () => {
      const fresh = await CombinedDispatch.findById(req.params.id).session(session);
      if (!fresh) throw ApiError.notFound('Combined dispatch not found');
      if (fresh.status !== 'Dispatched') {
        throw ApiError.conflict(`Delivery can only be confirmed once dispatched (current status: '${fresh.status}')`);
      }

      fresh.status = 'Delivered';
      fresh.deliveredDate = new Date();
      fresh.deliveryConfirmedBy = req.user._id;
      await fresh.save({ session });

      const underlying = await Dispatch.find({ _id: { $in: fresh.dispatches } }).session(session);
      for (const d of underlying) {
        if (d.status !== 'Dispatched') continue;
        d.status = 'Delivered';
        d.deliveredDate = fresh.deliveredDate;
        d.deliveryConfirmedBy = req.user._id;
        await d.save({ session });

        const item = await Item.findById(d.item).session(session);
        if (item && item.trackingType !== 'Batch') {
          const from = item.status;
          item.status = 'Closed';
          item.statusHistory.push({ from, to: 'Closed', changedBy: req.user._id, changedByName: req.user.name, remarks: `Delivery confirmed for Combined Dispatch ${fresh.dispatchNumber}` });
          await item.save({ session });
        }
      }

      combined = fresh;
      await recordAudit({ entityType: 'CombinedDispatch', entityId: combined._id, action: 'DELIVERY_CONFIRMED', user: req.user, session });
    });
  } finally {
    await session.endSession();
  }

  const buyer = await Buyer.findById(combined.buyer);
  events.deliveryConfirmed(combined, buyer).catch(() => {});

  res.json({ success: true, data: combined });
});

const closeCombinedDispatch = asyncHandler(async (req, res) => {
  const dispatch = await CombinedDispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Combined dispatch not found');
  if (dispatch.status !== 'Delivered') {
    throw ApiError.conflict(`Only a 'Delivered' dispatch can be closed (current status: '${dispatch.status}')`);
  }
  dispatch.status = 'Closed';
  await dispatch.save();
  await Dispatch.updateMany({ _id: { $in: dispatch.dispatches }, status: 'Delivered' }, { $set: { status: 'Closed' } });
  await recordAudit({ entityType: 'CombinedDispatch', entityId: dispatch._id, action: 'CLOSE', user: req.user });
  res.json({ success: true, data: dispatch });
});

module.exports = {
  listCombinedDispatches,
  getCombinedDispatch,
  createCombinedDispatch,
  updateCombinedDispatch,
  scheduleCombinedDispatch,
  markCombinedDispatched,
  confirmCombinedDelivery,
  closeCombinedDispatch,
};
