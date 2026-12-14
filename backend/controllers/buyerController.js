const mongoose = require('mongoose');
const Buyer = require('../models/Buyer');
const BuyerEnquiry = require('../models/BuyerEnquiry');
const BuyerAdvanceLedgerEntry = require('../models/BuyerAdvanceLedgerEntry');
const Dispatch = require('../models/Dispatch');
const Invoice = require('../models/Invoice');
const SaleProposal = require('../models/SaleProposal');
const SalesInquiry = require('../models/SalesInquiry');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { generateBuyerId } = require('../utils/idGenerator');
const { getPagination, buildPaginatedResult } = require('../utils/paginate');
const { searchRegex } = require('../utils/searchRegex');
const { BUYER_ENQUIRY_STATUS } = require('../config/constants');
const { resolveOptionalItemRef } = require('../utils/itemRef');
const { assertNoDependents } = require('../utils/dependencyGuard');

const listBuyers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  // See customerController.listCustomers for why {$ne: true} is used
  // instead of a literal `false` match.
  const filter = { isArchived: { $ne: true } };
  if (req.query.includeArchived === 'true') delete filter.isArchived;
  if (req.query.search) {
    const term = searchRegex(req.query.search);
    filter.$or = [
      { name: term },
      { businessName: term },
      { phone: term },
    ];
  }
  const [items, total] = await Promise.all([
    Buyer.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Buyer.countDocuments(filter),
  ]);
  res.json({ success: true, ...buildPaginatedResult(items, total, page, limit) });
});

const createBuyer = asyncHandler(async (req, res) => {
  const buyerId = await generateBuyerId();
  // Phase X (T-04 fix): explicit field list, never a raw req.body spread -
  // isActive/isArchived/archivedAt/archivedBy/archiveReason/restoredAt/
  // restoredBy/restoreReason are deliberately never assignable at
  // creation, mirroring updateBuyer's own BUYER_ARCHIVE_FIELDS protection.
  // advanceBalance is also excluded - it is a derived display cache kept
  // in sync exclusively by paymentController's overpayment/refund
  // transactions (see models/Buyer.js), never something a creation
  // request legitimately supplies; a brand-new buyer always starts at the
  // model's own default of 0.
  const buyer = await Buyer.create({
    buyerId,
    name: req.body.name,
    businessName: req.body.businessName,
    phone: req.body.phone,
    email: req.body.email,
    address: req.body.address,
    gstin: req.body.gstin,
    notes: req.body.notes,
    createdBy: req.user._id,
  });
  await recordAudit({ entityType: 'Buyer', entityId: buyer._id, action: 'CREATE', user: req.user });
  res.status(201).json({ success: true, data: buyer });
});

const getBuyer = asyncHandler(async (req, res) => {
  const buyer = await Buyer.findById(req.params.id);
  if (!buyer) throw ApiError.notFound('Buyer not found');
  const enquiries = await BuyerEnquiry.find({ buyer: buyer._id }).populate('item', 'itemId name status estimatedResaleValue mainPhoto');
  res.json({ success: true, data: { buyer, enquiries } });
});

// Phase D-1A: the new archive/restore fields are stripped from the payload
// here so this generic update endpoint can never be used as a bypass
// around the dedicated, audited, mandatory-reason archiveBuyer/
// restoreBuyer actions below.
const BUYER_ARCHIVE_FIELDS = ['isArchived', 'archivedAt', 'archivedBy', 'archiveReason', 'restoredAt', 'restoredBy', 'restoreReason'];

const updateBuyer = asyncHandler(async (req, res) => {
  const buyer = await Buyer.findById(req.params.id);
  if (!buyer) throw ApiError.notFound('Buyer not found');
  const payload = { ...req.body };
  for (const field of BUYER_ARCHIVE_FIELDS) delete payload[field];
  Object.assign(buyer, payload);
  await buyer.save();
  await recordAudit({ entityType: 'Buyer', entityId: buyer._id, action: 'UPDATE', user: req.user });
  res.json({ success: true, data: buyer });
});

const archiveBuyer = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to archive this record.');

  const session = await mongoose.startSession();
  let archived;
  try {
    await session.withTransaction(async () => {
      const buyer = await Buyer.findById(req.params.id).session(session);
      if (!buyer) throw ApiError.notFound('Buyer not found');
      if (buyer.isArchived) throw ApiError.conflict('This record is already archived.');

      buyer.isArchived = true;
      buyer.archivedAt = new Date();
      buyer.archivedBy = req.user._id;
      buyer.archiveReason = reason;
      await buyer.save({ session });

      await recordAudit({
        entityType: 'Buyer',
        entityId: buyer._id,
        action: 'ARCHIVE',
        user: req.user,
        remarks: reason,
        session,
      });
      archived = buyer;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: archived });
});

const restoreBuyer = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to restore this record.');

  const session = await mongoose.startSession();
  let restored;
  try {
    await session.withTransaction(async () => {
      const buyer = await Buyer.findById(req.params.id).session(session);
      if (!buyer) throw ApiError.notFound('Buyer not found');
      if (!buyer.isArchived) throw ApiError.conflict('This record is not archived.');

      buyer.isArchived = false;
      buyer.restoredAt = new Date();
      buyer.restoredBy = req.user._id;
      buyer.restoreReason = reason;
      await buyer.save({ session });

      await recordAudit({
        entityType: 'Buyer',
        entityId: buyer._id,
        action: 'RESTORE',
        user: req.user,
        remarks: reason,
        session,
      });
      restored = buyer;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: restored });
});

// Final Change Phase, Change 4: permanently deletes a Buyer only when
// nothing anywhere references it - archiveBuyer/restoreBuyer are left
// completely intact for every record that has any history.
const deleteBuyer = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this record.');

  const buyer = await Buyer.findById(req.params.id);
  if (!buyer) throw ApiError.notFound('Buyer not found');

  await assertNoDependents(buyer._id, [
    { model: BuyerAdvanceLedgerEntry, field: 'buyer', label: 'advance ledger entry(ies) for this buyer' },
    { model: BuyerEnquiry, field: 'buyer', label: 'buyer inquiry(ies) linked to this buyer' },
    { model: BuyerEnquiry, field: 'convertedToBuyer', label: 'buyer inquiry(ies) converted to this buyer' },
    { model: Dispatch, field: 'buyer', label: 'dispatch(es) for this buyer' },
    { model: Invoice, field: 'buyer', label: 'invoice(s)/quotation(s) for this buyer' },
    { model: SaleProposal, field: 'buyer', label: 'sale proposal(s) for this buyer' },
    { model: SalesInquiry, field: 'buyer', label: 'sales inquiry(ies) linked to this buyer' },
    { model: SalesInquiry, field: 'convertedToBuyer', label: 'sales inquiry(ies) converted to this buyer' },
  ], { entityLabel: 'buyer' });

  await buyer.deleteOne();
  await recordAudit({ entityType: 'Buyer', entityId: buyer._id, action: 'DELETE', user: req.user, remarks: reason, toValue: { buyerId: buyer.buyerId, name: buyer.name } });
  res.json({ success: true, message: 'Buyer deleted' });
});

// Lists Buyer Inquiries (BuyerEnquiry records) across all buyers, for the
// dedicated Buyer Inquiry management page - getBuyer() above already
// returns a single buyer's enquiries inline for their profile page.
const listEnquiries = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.buyer) filter.buyer = req.query.buyer;
  if (req.query.item) filter.item = req.query.item;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.priority) filter.priority = req.query.priority;
  if (req.query.search) {
    const term = searchRegex(req.query.search);
    filter.$or = [
      { buyerName: term },
      { companyName: term },
      { phone: term },
      { email: term },
      { productName: term },
      { productId: term },
    ];
  }

  const [enquiries, total] = await Promise.all([
    BuyerEnquiry.find(filter)
      .populate('buyer', 'buyerId name businessName phone email')
      .populate('item', 'itemId name sku category estimatedResaleValue mrp hrMartPrice status mainPhoto')
      .populate('convertedToBuyer', 'buyerId name businessName')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    BuyerEnquiry.countDocuments(filter),
  ]);
  res.json({ success: true, ...buildPaginatedResult(enquiries, total, page, limit) });
});

const getEnquiry = asyncHandler(async (req, res) => {
  const enquiry = await BuyerEnquiry.findById(req.params.id)
    .populate('buyer', 'buyerId name businessName phone email')
    .populate('item', 'itemId name sku category estimatedResaleValue mrp hrMartPrice status mainPhoto')
    .populate('convertedToBuyer', 'buyerId name businessName')
    .populate('negotiationHistory.by', 'name role');
  if (!enquiry) throw ApiError.notFound('Enquiry not found');
  res.json({ success: true, data: enquiry });
});

const updateEnquiryStatus = asyncHandler(async (req, res) => {
  const enquiry = await BuyerEnquiry.findById(req.params.id);
  if (!enquiry) throw ApiError.notFound('Enquiry not found');
  const { status } = req.body;
  if (!BUYER_ENQUIRY_STATUS.includes(status)) {
    throw ApiError.badRequest('Invalid status');
  }
  enquiry.status = status;
  await enquiry.save();
  await recordAudit({ entityType: 'BuyerEnquiry', entityId: enquiry._id, action: 'STATUS_CHANGE', user: req.user, toValue: status });
  res.json({ success: true, data: enquiry });
});

// All buyer and product details are entered manually - no existing Buyer or
// Item record is required. `buyer`/`item` are only set if the caller
// explicitly supplies one (e.g. picked from a dropdown as a convenience).
// Item Photo Management Phase D: `item`, if supplied, must name a real,
// existing Item - resolveOptionalItemRef rejects anything else safely.
const createEnquiry = asyncHandler(async (req, res) => {
  const { proposedPrice, note, ...rest } = req.body;
  const payload = { ...rest, createdBy: req.user._id };
  if (!payload.buyer) delete payload.buyer;
  const itemRef = await resolveOptionalItemRef(payload.item);
  if (itemRef === undefined || itemRef === null) delete payload.item;
  else payload.item = itemRef;
  if (proposedPrice !== undefined && proposedPrice !== '') {
    payload.negotiationHistory = [{ proposedPrice, note, by: req.user._id }];
  }
  const enquiry = await BuyerEnquiry.create(payload);
  await recordAudit({ entityType: 'BuyerEnquiry', entityId: enquiry._id, action: 'CREATE', user: req.user });
  res.status(201).json({ success: true, data: enquiry });
});

// Full edit of a buyer inquiry's manually entered fields. Only fields
// present in the request body are touched, so anything left out (e.g. a
// manually entered mrp the user didn't change) is preserved untouched.
const updateEnquiry = asyncHandler(async (req, res) => {
  const enquiry = await BuyerEnquiry.findById(req.params.id);
  if (!enquiry) throw ApiError.notFound('Enquiry not found');

  const immutable = ['convertedToBuyer', 'convertedAt', 'negotiationHistory', 'createdBy'];
  const body = { ...req.body };
  if ('item' in body) body.item = await resolveOptionalItemRef(body.item);
  for (const key of Object.keys(body)) {
    if (!immutable.includes(key)) enquiry[key] = body[key];
  }
  enquiry.updatedBy = req.user._id;
  await enquiry.save();

  await recordAudit({ entityType: 'BuyerEnquiry', entityId: enquiry._id, action: 'UPDATE', user: req.user });
  res.json({ success: true, data: enquiry });
});

const addNegotiation = asyncHandler(async (req, res) => {
  const enquiry = await BuyerEnquiry.findById(req.params.id);
  if (!enquiry) throw ApiError.notFound('Enquiry not found');
  const { proposedPrice, note } = req.body;
  if (proposedPrice === undefined) throw ApiError.badRequest('proposedPrice is required');
  // Final Change Phase, Change 3: a directly user-entered Rupee amount.
  // This route has no express-validator chain at all (pre-existing, not
  // introduced here), so the check is made inline.
  if (!(proposedPrice >= 0) || !Number.isInteger(Number(proposedPrice))) {
    throw ApiError.badRequest('proposedPrice must be a non-negative whole Rupee amount (no decimal places).');
  }
  enquiry.negotiationHistory.push({ proposedPrice, note, by: req.user._id });
  enquiry.status = 'Negotiating';
  await enquiry.save();
  res.json({ success: true, data: enquiry });
});

// Converts a buyer inquiry's manually entered contact details into a full
// Buyer record - explicit and opt-in, so no duplicate Buyer is ever
// created automatically just because a name was typed into the form.
const convertToBuyer = asyncHandler(async (req, res) => {
  const enquiry = await BuyerEnquiry.findById(req.params.id);
  if (!enquiry) throw ApiError.notFound('Enquiry not found');
  if (enquiry.convertedToBuyer) {
    throw ApiError.conflict('This inquiry has already been converted to a buyer');
  }

  const buyerId = await generateBuyerId();
  const buyer = await Buyer.create({
    buyerId,
    name: enquiry.buyerName,
    businessName: enquiry.companyName,
    phone: enquiry.phone,
    email: enquiry.email,
    address: enquiry.address,
    createdBy: req.user._id,
  });

  enquiry.convertedToBuyer = buyer._id;
  enquiry.buyer = buyer._id;
  enquiry.convertedAt = new Date();
  enquiry.status = 'Converted';
  await enquiry.save();

  await recordAudit({ entityType: 'BuyerEnquiry', entityId: enquiry._id, action: 'CONVERT_TO_BUYER', user: req.user, toValue: { buyerId } });
  res.status(201).json({ success: true, data: { enquiry, buyer } });
});

// Global Delete Management System, Phase 1: a Buyer Inquiry is pure lead
// data - nothing anywhere references a BuyerEnquiry by its own id (unlike
// Buyer/Item/Invoice, nothing downstream is ever built from one), so no
// dependency check is needed before removing it. Admin-only by default
// (deleteRoles in scripts/seedRolePermissions.js) - an Admin can grant it
// to any other role from Manage Permissions.
const deleteEnquiry = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this inquiry.');

  const enquiry = await BuyerEnquiry.findById(req.params.id);
  if (!enquiry) throw ApiError.notFound('Buyer inquiry not found');

  await enquiry.deleteOne();
  await recordAudit({ entityType: 'BuyerEnquiry', entityId: enquiry._id, action: 'DELETE', user: req.user, remarks: reason, toValue: { buyerName: enquiry.buyerName, productName: enquiry.productName } });
  res.json({ success: true, message: 'Buyer inquiry deleted' });
});

module.exports = {
  listBuyers,
  createBuyer,
  getBuyer,
  updateBuyer,
  archiveBuyer,
  restoreBuyer,
  deleteBuyer,
  listEnquiries,
  getEnquiry,
  updateEnquiryStatus,
  createEnquiry,
  updateEnquiry,
  addNegotiation,
  convertToBuyer,
  deleteEnquiry,
};
