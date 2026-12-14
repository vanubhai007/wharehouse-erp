const mongoose = require('mongoose');
const fileSchema = require('./shared/fileSchema');
const { CUSTOMER_TYPES } = require('../config/constants');

// NOTE ON DOMAIN MODEL (confirm with business):
// In this ERP a "Customer" and an "Owner" are the same entity: the party
// who consigns assets into the warehouse, approves their sale, and is paid
// out. customerType distinguishes Individual/Business owners from Vendors.
// A separate "Buyer" model (models/Buyer.js) represents the purchasing side.
const customerSchema = new mongoose.Schema(
  {
    customerId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    businessName: { type: String, trim: true },
    customerType: { type: String, enum: CUSTOMER_TYPES, default: 'Individual Owner' },
    phone: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    address: { type: String },
    contactPerson: { type: String },
    gstin: { type: String },
    billingDetails: { type: String },
    // Phase F: optional, Admin-only link to the Sales Agent who manages
    // this Customer/Owner relationship. Deliberately independent of
    // Item.salesAgent (which drives commission calculation - see
    // agentCommissionController.calculateCommission) - this field flows
    // into SalesInquiry/Invoice for internal tracking only, never into
    // commission math. One Customer has at most one currently assigned
    // agent; changing it is never retroactive (see salesInquiryController
    // and invoiceController for the snapshot points).
    salesAgent: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesAgent' },
    agreement: {
      number: { type: String },
      startDate: { type: Date },
      endDate: { type: Date },
      ratePerSqFtPerMonth: { type: Number }, // overrides global default when set
      notes: { type: String },
    },
    documents: [fileSchema],
    photos: [fileSchema],
    notes: { type: String },
    // Owner Space Rent Management, Phase 1a: set to true the moment a
    // Final Invoice is generated for one of this owner's items (see
    // invoiceController's two Final-Invoice creation paths), so staff know
    // a new Total Occupied Space needs manual confirmation. Deliberately
    // never auto-clears the space value itself and never estimates a new
    // one - only cleared once an actual new OwnerSpaceRecord is confirmed
    // (see ownerRentController.createSpaceRecord).
    spaceUpdatePending: { type: Boolean, default: false },
    spaceUpdatePendingSince: { type: Date },
    spaceUpdatePendingReason: { type: String },
    isActive: { type: Boolean, default: true },
    // Phase D-1A: deliberately independent of isActive - isActive still
    // means "operationally active/inactive" exactly as before; isArchived
    // means "removed from active master-data lists via the Delete/Archive
    // feature." Archiving never touches isActive, and restoring never
    // touches it either - see customerController.archiveCustomer/
    // restoreCustomer, which only ever read/write isArchived and its own
    // metadata below.
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    archiveReason: { type: String },
    restoredAt: { type: Date },
    restoredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    restoreReason: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

customerSchema.index({ name: 'text', businessName: 'text', phone: 'text', email: 'text' });

module.exports = mongoose.model('Customer', customerSchema);
