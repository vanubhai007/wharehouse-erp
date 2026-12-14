const Dispatch = require('../models/Dispatch');
const SaleProposal = require('../models/SaleProposal');
const Invoice = require('../models/Invoice');
const Item = require('../models/Item');
const Buyer = require('../models/Buyer');
const Expense = require('../models/Expense');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { generateYearlyId } = require('../utils/idGenerator');
const { mapUploadedFiles } = require('../utils/fileMapper');
const { generateDispatchNotePdf } = require('../services/pdfService');
const { events } = require('../services/notificationService');

const listDispatches = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const dispatches = await Dispatch.find(filter)
    .populate('item', 'itemId name status')
    .populate('buyer', 'buyerId name businessName')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: dispatches });
});

const getDispatch = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id).populate('item').populate('buyer').populate('saleProposal');
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
  res.json({ success: true, data: dispatch });
});

// A dispatch can only be requested once the sale has actually been invoiced
// (proposal.status === 'Converted'), which itself was only reachable after
// owner approval - this is the "block dispatch until approval" rule.
const createDispatch = asyncHandler(async (req, res) => {
  const proposal = await SaleProposal.findById(req.body.saleProposal).populate('item').populate('buyer');
  if (!proposal) throw ApiError.badRequest('Invalid sale proposal');
  if (proposal.status !== 'Converted') {
    throw ApiError.forbidden(`Dispatch cannot be created until the sale is approved and invoiced (current status: '${proposal.status}')`);
  }
  // Bug fix: an Owner-consolidated multi-item (Combined Invoice) proposal
  // has no single Item to dispatch here and its Invoice only ever links
  // back via the plural `saleProposals` array (never the singular
  // `saleProposal` field this endpoint looks up below) - without this
  // check the request fell through to a misleading "No active invoice
  // exists" error instead of pointing at the right workflow. The frontend
  // (DispatchForm.jsx) already excludes these from its picker; this is
  // defense in depth against any other caller of this endpoint.
  if (Array.isArray(proposal.items) && proposal.items.length > 0) {
    throw ApiError.badRequest('This is a multi-item Combined Invoice proposal - create its dispatch as a Combined Dispatch from the Invoice page instead.');
  }

  const existing = await Dispatch.findOne({ saleProposal: proposal._id });
  if (existing) {
    return res.status(200).json({ success: true, data: existing, message: 'A dispatch already exists for this sale' });
  }

  // Phase INV-C: Dispatch remains one record per SaleProposal (the
  // dedup check just above is unchanged) - this phase does not introduce
  // splitting one sale's quantity across multiple separate dispatch
  // records (see the INV-C final report's "known limitations" for why
  // that is flagged, not built, here). The quantity carried is always the
  // invoice's own quantity for this exact sale, and can never be
  // overridden to something larger by the request - stock was already
  // fully allocated/decremented at proposal time (see
  // services/stockAllocationService.js); dispatch never touches it again.
  const invoice = await Invoice.findOne({ saleProposal: proposal._id, type: 'Invoice', status: 'Active' });
  if (!invoice) throw ApiError.conflict('No active invoice exists for this sale proposal - dispatch requires an invoiced sale.');
  const dispatchQuantity = req.body.quantity !== undefined ? Number(req.body.quantity) : invoice.quantity || 1;
  if (!Number.isInteger(dispatchQuantity) || dispatchQuantity < 1) {
    throw ApiError.badRequest('Dispatch quantity must be a whole number of at least 1.');
  }
  if (dispatchQuantity > (invoice.quantity || 1)) {
    throw ApiError.conflict(`Dispatch quantity (${dispatchQuantity}) cannot exceed the invoice's quantity (${invoice.quantity || 1}).`);
  }

  const settings = await Settings.getSettings();
  const dispatchNumber = await generateYearlyId(settings.dispatchNotePrefix, 'dispatch');

  const dispatch = await Dispatch.create({
    dispatchNumber,
    item: proposal.item._id,
    saleProposal: proposal._id,
    quantity: dispatchQuantity,
    buyer: proposal.buyer._id,
    deliveryAddress: req.body.deliveryAddress,
    deliveryContactName: req.body.deliveryContactName,
    deliveryContactPhone: req.body.deliveryContactPhone,
    transporterName: req.body.transporterName,
    trackingReference: req.body.trackingReference,
    scheduledDate: req.body.scheduledDate,
    outboundLogisticsCost: req.body.outboundLogisticsCost || 0,
    createdBy: req.user._id,
  });

  const item = await Item.findById(proposal.item._id);
  if (item.status === 'Sold') {
    const from = item.status;
    item.status = 'Dispatch Pending';
    item.statusHistory.push({ from, to: 'Dispatch Pending', changedBy: req.user._id, changedByName: req.user.name, remarks: `Dispatch ${dispatchNumber} created` });
    await item.save();
  }

  await recordAudit({ entityType: 'Dispatch', entityId: dispatch._id, action: 'CREATE', user: req.user });
  res.status(201).json({ success: true, data: dispatch });
});

// Schedules a pending dispatch (assigns/confirms transporter, tracking and a
// scheduled date) without yet marking it physically dispatched. Optional -
// markDispatched already accepts either 'Pending' or 'Scheduled' as a valid
// starting point, so this step makes an available transition real without
// making it mandatory.
const scheduleDispatch = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
  if (dispatch.status !== 'Pending') {
    throw ApiError.conflict(`Only a 'Pending' dispatch can be scheduled (current status: '${dispatch.status}')`);
  }
  dispatch.status = 'Scheduled';
  if (req.body.scheduledDate !== undefined) dispatch.scheduledDate = req.body.scheduledDate;
  if (req.body.transporterName !== undefined) dispatch.transporterName = req.body.transporterName;
  if (req.body.trackingReference !== undefined) dispatch.trackingReference = req.body.trackingReference;
  await dispatch.save();
  await recordAudit({ entityType: 'Dispatch', entityId: dispatch._id, action: 'SCHEDULE', user: req.user });
  res.json({ success: true, data: dispatch });
});

const updateDispatch = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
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

// Marks the item as physically dispatched - logs the outbound logistics
// cost as an Expense so it feeds the item's cost sheet, and advances the
// item lifecycle status.
const markDispatched = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
  if (dispatch.status !== 'Pending' && dispatch.status !== 'Scheduled') {
    throw ApiError.conflict(`Cannot mark dispatched from status '${dispatch.status}'`);
  }

  dispatch.status = 'Dispatched';
  dispatch.dispatchedDate = new Date();
  // Final Change Phase, Change 3: a directly user-entered Rupee amount.
  // This route has no express-validator chain at all (pre-existing, not
  // introduced here), so the check is made inline.
  if (req.body.outboundLogisticsCost !== undefined) {
    if (!(req.body.outboundLogisticsCost >= 0) || !Number.isInteger(Number(req.body.outboundLogisticsCost))) {
      throw ApiError.badRequest('Outbound logistics cost must be a non-negative whole Rupee amount (no decimal places).');
    }
    dispatch.outboundLogisticsCost = req.body.outboundLogisticsCost;
  }
  if (req.body.transporterName) dispatch.transporterName = req.body.transporterName;
  if (req.body.trackingReference) dispatch.trackingReference = req.body.trackingReference;
  await dispatch.save();

  if (dispatch.outboundLogisticsCost > 0) {
    await Expense.create({
      item: dispatch.item,
      category: 'Outbound Logistics',
      amount: dispatch.outboundLogisticsCost,
      date: dispatch.dispatchedDate,
      vendor: dispatch.transporterName,
      notes: `Dispatch ${dispatch.dispatchNumber}`,
      dedupeKey: `dispatch:${dispatch._id}`,
      createdBy: req.user._id,
    });
  }

  const item = await Item.findById(dispatch.item).populate('owner');
  // Phase INV-C: a 'Batch'-tracked item is a shared pool that may still
  // hold other proposals/sales at other stages - dispatching THIS one
  // sale's quantity must never flip the ENTIRE item's status (it was never
  // moved away from 'Available for Sale' in the first place - see
  // saleProposalController's itemStatusIsProposalDriven). Only a
  // Serialized item (exactly one sale possible at a time) still has its
  // status advanced here exactly as before this phase.
  if (item.trackingType !== 'Batch') {
    const from = item.status;
    item.status = 'Dispatched';
    item.dispatchedDate = dispatch.dispatchedDate;
    item.statusHistory.push({ from, to: 'Dispatched', changedBy: req.user._id, changedByName: req.user.name, remarks: `Dispatch ${dispatch.dispatchNumber}` });
    await item.save();
  }

  const buyer = await Buyer.findById(dispatch.buyer);
  events.dispatchScheduled(dispatch, buyer).catch(() => {});

  await recordAudit({ entityType: 'Dispatch', entityId: dispatch._id, action: 'DISPATCHED', user: req.user });
  res.json({ success: true, data: dispatch });
});

const addDeliveryProof = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
  if (!req.files || req.files.length === 0) throw ApiError.badRequest('No files uploaded');
  dispatch.deliveryProof.push(...mapUploadedFiles(req.files, req.user._id, 'Delivery proof'));
  await dispatch.save();
  res.status(201).json({ success: true, data: dispatch });
});

// Mirrors itemController.removeMedia's exact pattern: removes one file
// reference from the array. Authorized the same way adding one is
// (canManage on this route) - only staff who can manage this dispatch at
// all may remove a delivery-proof file from it.
const removeDeliveryProof = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
  dispatch.deliveryProof = dispatch.deliveryProof.filter((p) => String(p._id) !== req.params.fileId);
  await dispatch.save();
  await recordAudit({ entityType: 'Dispatch', entityId: dispatch._id, action: 'REMOVE_PROOF', user: req.user });
  res.json({ success: true, data: dispatch });
});

// Confirms delivery - sets the dispatch itself to 'Delivered', a real,
// persisted, queryable state (previously this was overwritten to 'Closed'
// in the same request, so it was never actually observable). The Item's own
// lifecycle is unaffected by this change - it still moves straight to
// 'Closed' here, exactly as before, so nothing downstream (invoice,
// settlement, commission, inventory reporting) that keys off Item.status
// changes behavior. Closing the Dispatch record itself is now a separate,
// explicit step (closeDispatch, below).
const confirmDelivery = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
  if (dispatch.status !== 'Dispatched') {
    throw ApiError.conflict(`Delivery can only be confirmed once the item has been dispatched (current status: '${dispatch.status}')`);
  }

  dispatch.status = 'Delivered';
  dispatch.deliveredDate = new Date();
  dispatch.deliveryConfirmedBy = req.user._id;
  await dispatch.save();

  const item = await Item.findById(dispatch.item);
  // Phase INV-C: same reasoning as markDispatched above - never close out
  // a shared Batch item's status over one sale's delivery.
  if (item.trackingType !== 'Batch') {
    const from = item.status;
    item.status = 'Closed';
    item.statusHistory.push({ from, to: 'Closed', changedBy: req.user._id, changedByName: req.user.name, remarks: `Delivery confirmed for dispatch ${dispatch.dispatchNumber}` });
    await item.save();
  }

  const buyer = await Buyer.findById(dispatch.buyer);
  events.deliveryConfirmed(dispatch, buyer).catch(() => {});

  await recordAudit({ entityType: 'Dispatch', entityId: dispatch._id, action: 'DELIVERY_CONFIRMED', user: req.user });
  res.json({ success: true, data: dispatch });
});

// Separate, explicit action that closes the dispatch record once delivery
// has been confirmed.
const closeDispatch = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id);
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
  if (dispatch.status !== 'Delivered') {
    throw ApiError.conflict(`Only a 'Delivered' dispatch can be closed (current status: '${dispatch.status}')`);
  }
  dispatch.status = 'Closed';
  await dispatch.save();
  await recordAudit({ entityType: 'Dispatch', entityId: dispatch._id, action: 'CLOSE', user: req.user });
  res.json({ success: true, data: dispatch });
});

const downloadDispatchNote = asyncHandler(async (req, res) => {
  const dispatch = await Dispatch.findById(req.params.id).populate('item');
  if (!dispatch) throw ApiError.notFound('Dispatch not found');
  const settings = await Settings.getSettings();
  generateDispatchNotePdf(res, dispatch, dispatch.item, settings);
});

module.exports = {
  listDispatches,
  getDispatch,
  createDispatch,
  updateDispatch,
  scheduleDispatch,
  markDispatched,
  addDeliveryProof,
  removeDeliveryProof,
  confirmDelivery,
  closeDispatch,
  downloadDispatchNote,
};
