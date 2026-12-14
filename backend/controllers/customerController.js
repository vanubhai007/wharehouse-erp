const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const Item = require('../models/Item');
const Expense = require('../models/Expense');
const Invoice = require('../models/Invoice');
const Settlement = require('../models/Settlement');
const OwnerSettlementRecovery = require('../models/OwnerSettlementRecovery');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { generateCustomerId } = require('../utils/idGenerator');
const { getPagination, buildPaginatedResult } = require('../utils/paginate');
const { searchRegex } = require('../utils/searchRegex');
const { assertNoDependents } = require('../utils/dependencyGuard');
const { mapUploadedFiles } = require('../utils/fileMapper');
const { sanitizeFileRefs } = require('../utils/fileRefs');
const { resolveOptionalAgentRef } = require('../utils/agentRef');
const { ROLES } = require('../config/constants');

// Phase F: assigning/reassigning a Customer's Sales Agent is Admin-only -
// stricter than the general customers.create/edit permission (which also
// covers Warehouse Manager/Accounts). Reuses the existing ROLES primitive
// directly (same pattern as agentPortalRoutes' authorize(ROLES.SALES_AGENT))
// rather than inventing a new permission concept.
//
// Only an actual CHANGE requires Admin - the frontend form round-trips the
// customer's current salesAgent value on every save regardless of who is
// editing, so a non-Admin saving unrelated fields on an already-assigned
// customer must not be blocked just because that unchanged value is
// present in the body. `currentValue` is the customer's existing
// salesAgent (undefined for a brand-new customer).
async function resolveCustomerSalesAgent(body, currentValue, user) {
  if (body.salesAgent === undefined) return undefined;
  const requested = body.salesAgent ? String(body.salesAgent) : '';
  const current = currentValue ? String(currentValue) : '';
  if (requested === current) return undefined; // no change - leave untouched regardless of role
  if (user.role !== ROLES.ADMIN) {
    throw ApiError.forbidden("Only Admin can assign or change a Customer's Sales Agent.");
  }
  return resolveOptionalAgentRef(body.salesAgent);
}

const CUSTOMER_FILE_FIELDS = { documents: 'customers', photos: 'customers' };

const listCustomers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  // {$ne: true} rather than a literal `false` match - a pre-existing
  // Customer document (created before this field existed, or inserted by
  // any path that bypasses Mongoose) has isArchived simply absent in its
  // stored BSON. MongoDB's query engine, unlike a hydrated Mongoose
  // document, does not know about this field's schema default, so a
  // literal `isArchived: false` filter would silently exclude every such
  // pre-existing record from the default list - {$ne: true} correctly
  // treats "false" and "absent" the same way.
  const filter = { isArchived: { $ne: true } };
  if (req.query.includeArchived === 'true') delete filter.isArchived;
  if (req.query.customerType) filter.customerType = req.query.customerType;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
  if (req.query.search) {
    const term = searchRegex(req.query.search);
    filter.$or = [
      { name: term },
      { businessName: term },
      { phone: term },
      { email: term },
      { customerId: term },
    ];
  }
  const [items, total] = await Promise.all([
    // _id breaks createdAt ties so pages never overlap or skip records.
    Customer.find(filter).populate('salesAgent', 'name').sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
    Customer.countDocuments(filter),
  ]);
  res.json({ success: true, ...buildPaginatedResult(items, total, page, limit) });
});

const createCustomer = asyncHandler(async (req, res) => {
  sanitizeFileRefs(req.body, CUSTOMER_FILE_FIELDS, null, req.user);
  const customerId = await generateCustomerId();
  const payload = { ...req.body };
  const salesAgentRef = await resolveCustomerSalesAgent(payload, undefined, req.user);
  if (salesAgentRef === undefined) delete payload.salesAgent;
  else payload.salesAgent = salesAgentRef;
  // Phase W (T-03 fix): explicit field list, never a raw payload spread -
  // isActive/isArchived/archivedAt/archivedBy/archiveReason/restoredAt/
  // restoredBy/restoreReason are deliberately never assignable at
  // creation, mirroring CUSTOMER_IMMUTABLE_FIELDS' own protection on
  // update (see updateCustomer below). documents/photos ARE included -
  // they are pre-existing, legitimately creatable fields already fully
  // validated/rejected by sanitizeFileRefs above (see fileRefs.test.js's
  // "1. POST /api/customers" coverage), so including them never reopens
  // the mass-assignment gap this fix closes. salesAgent uses the
  // already-resolved, permission-checked value from `payload` above,
  // never the raw request value.
  const customer = await Customer.create({
    customerId,
    name: payload.name,
    businessName: payload.businessName,
    customerType: payload.customerType,
    phone: payload.phone,
    email: payload.email,
    address: payload.address,
    contactPerson: payload.contactPerson,
    gstin: payload.gstin,
    billingDetails: payload.billingDetails,
    salesAgent: payload.salesAgent,
    agreement: payload.agreement,
    documents: payload.documents,
    photos: payload.photos,
    notes: payload.notes,
    createdBy: req.user._id,
  });
  await recordAudit({ entityType: 'Customer', entityId: customer._id, action: 'CREATE', user: req.user, toValue: customer.toObject() });
  res.status(201).json({ success: true, data: customer });
});

const getCustomer = asyncHandler(async (req, res) => {
  const customer = await Customer.findById(req.params.id).populate('salesAgent', 'name');
  if (!customer) throw ApiError.notFound('Customer not found');
  res.json({ success: true, data: customer });
});

// Profile view: customer + linked inventory, expenses summary, invoices and settlements.
const getCustomerProfile = asyncHandler(async (req, res) => {
  const customer = await Customer.findById(req.params.id).populate('salesAgent', 'name');
  if (!customer) throw ApiError.notFound('Customer not found');

  const items = await Item.find({ owner: customer._id }).sort({ createdAt: -1 });
  const itemIds = items.map((i) => i._id);

  const [expenses, invoices, settlements] = await Promise.all([
    // Change 5: `item: {$in: itemIds}` alone would silently drop a
    // permanently-deleted item's Expense history, since that item no
    // longer appears in `items`/`itemIds` above - the second $or clause
    // re-includes it via itemSnapshot.owner (see models/Expense.js),
    // which is only ever set on exactly that path.
    Expense.find({ $or: [{ item: { $in: itemIds } }, { 'itemSnapshot.owner': customer._id }] }).sort({ date: -1 }),
    Invoice.find({ item: { $in: itemIds } }).sort({ invoiceDate: -1 }),
    Settlement.find({ owner: customer._id }).sort({ createdAt: -1 }),
  ]);

  res.json({
    success: true,
    data: {
      customer,
      items,
      expenses,
      invoices,
      settlements,
      summary: {
        totalItems: items.length,
        totalExpenses: expenses.reduce((s, e) => s + e.amount, 0),
        totalInvoiced: invoices.reduce((s, i) => s + i.grandTotal, 0),
        totalSettled: settlements.filter((s) => s.status === 'Settled').reduce((s, x) => s + x.ownerPayable, 0),
        totalPendingSettlement: settlements.filter((s) => s.status === 'Pending').reduce((s, x) => s + x.ownerPayable, 0),
      },
    },
  });
});

// Fields that must never be overwritten by an update request. createdAt is
// the authoritative record-creation timestamp (Phase 3: Created Date) and
// must never shift on edit, however the request body is built.
// Phase D-1A: archive/restore fields added to this immutable list too, so
// the generic update endpoint can never be used as a bypass around the
// dedicated, audited, mandatory-reason archiveCustomer/restoreCustomer
// actions below.
const CUSTOMER_IMMUTABLE_FIELDS = [
  'customerId', 'createdAt', 'createdBy', 'isActive',
  'isArchived', 'archivedAt', 'archivedBy', 'archiveReason',
  'restoredAt', 'restoredBy', 'restoreReason',
];

const updateCustomer = asyncHandler(async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) throw ApiError.notFound('Customer not found');
  const before = customer.toObject();
  sanitizeFileRefs(req.body, CUSTOMER_FILE_FIELDS, customer, req.user);
  const payload = { ...req.body };
  for (const field of CUSTOMER_IMMUTABLE_FIELDS) delete payload[field];
  const salesAgentRef = await resolveCustomerSalesAgent(payload, customer.salesAgent, req.user);
  if (salesAgentRef === undefined) delete payload.salesAgent;
  else payload.salesAgent = salesAgentRef;
  Object.assign(customer, payload, { updatedBy: req.user._id });
  await customer.save();
  await recordAudit({ entityType: 'Customer', entityId: customer._id, action: 'UPDATE', user: req.user, fromValue: before, toValue: customer.toObject() });
  res.json({ success: true, data: customer });
});

const setActive = asyncHandler(async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) throw ApiError.notFound('Customer not found');
  customer.isActive = req.body.isActive;
  await customer.save();
  await recordAudit({ entityType: 'Customer', entityId: customer._id, action: customer.isActive ? 'ACTIVATE' : 'DEACTIVATE', user: req.user });
  res.json({ success: true, data: customer });
});

// Phase D-1A: Soft Delete / Archive. Independent of isActive - never reads
// or writes it. Wrapped in a transaction so the flag flip and its audit
// entry commit or roll back together (see utils/audit.js for why this is
// necessary and how it differs from reverseCommission/reverseSettlement's
// existing, non-atomic pattern).
const archiveCustomer = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to archive this record.');

  const session = await mongoose.startSession();
  let archived;
  try {
    await session.withTransaction(async () => {
      const customer = await Customer.findById(req.params.id).session(session);
      if (!customer) throw ApiError.notFound('Customer not found');
      if (customer.isArchived) throw ApiError.conflict('This record is already archived.');

      customer.isArchived = true;
      customer.archivedAt = new Date();
      customer.archivedBy = req.user._id;
      customer.archiveReason = reason;
      await customer.save({ session });

      await recordAudit({
        entityType: 'Customer',
        entityId: customer._id,
        action: 'ARCHIVE',
        user: req.user,
        remarks: reason,
        session,
      });
      archived = customer;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: archived });
});

const restoreCustomer = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to restore this record.');

  const session = await mongoose.startSession();
  let restored;
  try {
    await session.withTransaction(async () => {
      const customer = await Customer.findById(req.params.id).session(session);
      if (!customer) throw ApiError.notFound('Customer not found');
      if (!customer.isArchived) throw ApiError.conflict('This record is not archived.');

      // Restore never touches isActive - deliberately, per the approved
      // business rule that Archive/Restore and Active/Deactivate are two
      // fully independent states.
      customer.isArchived = false;
      customer.restoredAt = new Date();
      customer.restoredBy = req.user._id;
      customer.restoreReason = reason;
      await customer.save({ session });

      await recordAudit({
        entityType: 'Customer',
        entityId: customer._id,
        action: 'RESTORE',
        user: req.user,
        remarks: reason,
        session,
      });
      restored = customer;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: restored });
});

// Final Change Phase, Change 4: permanently deletes a Customer only when
// nothing anywhere references it as an owner - archiveCustomer/
// restoreCustomer are left completely intact for every record that has
// any history, which is still the only way to retire those (via the
// Admin-only legacy archive view).
const deleteCustomer = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this record.');

  const customer = await Customer.findById(req.params.id);
  if (!customer) throw ApiError.notFound('Customer not found');

  await assertNoDependents(customer._id, [
    { model: Item, field: 'owner', label: 'item(s) owned by this customer' },
    { model: Settlement, field: 'owner', label: 'settlement(s) for this customer' },
    { model: OwnerSettlementRecovery, field: 'owner', label: 'owner settlement recovery case(s) for this customer' },
  ], { entityLabel: 'customer' });

  await customer.deleteOne();
  await recordAudit({ entityType: 'Customer', entityId: customer._id, action: 'DELETE', user: req.user, remarks: reason, toValue: { customerId: customer.customerId, name: customer.name } });
  res.json({ success: true, message: 'Customer deleted' });
});

const addDocuments = asyncHandler(async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) throw ApiError.notFound('Customer not found');
  if (!req.files || req.files.length === 0) throw ApiError.badRequest('No files uploaded');
  const target = req.body.target === 'photos' ? 'photos' : 'documents';
  const files = mapUploadedFiles(req.files, req.user._id, req.body.label);
  customer[target].push(...files);
  await customer.save();
  res.status(201).json({ success: true, data: customer });
});

const removeDocument = asyncHandler(async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) throw ApiError.notFound('Customer not found');
  customer.documents = customer.documents.filter((d) => String(d._id) !== req.params.fileId);
  customer.photos = customer.photos.filter((d) => String(d._id) !== req.params.fileId);
  await customer.save();
  res.json({ success: true, data: customer });
});

module.exports = {
  listCustomers,
  createCustomer,
  getCustomer,
  getCustomerProfile,
  updateCustomer,
  setActive,
  archiveCustomer,
  restoreCustomer,
  deleteCustomer,
  addDocuments,
  removeDocument,
};
