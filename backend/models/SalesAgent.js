const mongoose = require('mongoose');

// A Sales Agent is both a business-entity record (commission rate,
// attribution target for Items/SalesInquiries - future phases) and is
// linked 1:1 to its own login User account (role 'Sales Agent'). The two are
// kept separate, the same way Customer/Buyer are already kept separate from
// User, so commission/business fields never bloat the generic login model.
//
// CONFIRM WITH BUSINESS: commissionPercent is a flat percentage only. Custom/
// tiered commission calculation rules are explicitly NOT implemented here -
// open question raised separately before any such logic is built.
const salesAgentSchema = new mongoose.Schema(
  {
    agentId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    // Phase Y: business-contact address, editable only through the Admin
    // profile-management flow below - no other existing field maps to this,
    // so it is a new, optional, non-breaking addition.
    address: { type: String, trim: true },
    commissionPercent: { type: Number, required: true, min: 0, max: 100 },
    isActive: { type: Boolean, default: true },
    // Phase D-1A: independent of isActive (same reasoning as Customer.js) -
    // isActive is untouched by Archive/Restore.
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    archiveReason: { type: String },
    restoredAt: { type: Date },
    restoredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    restoreReason: { type: String },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

salesAgentSchema.index({ name: 'text', phone: 'text', email: 'text' });

module.exports = mongoose.model('SalesAgent', salesAgentSchema);
