const mongoose = require('mongoose');

const buyerSchema = new mongoose.Schema(
  {
    buyerId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    businessName: { type: String, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    address: { type: String },
    gstin: { type: String },
    notes: { type: String },
    isActive: { type: Boolean, default: true },
    // Denormalized display cache of this buyer's total advance balance across
    // all BuyerAdvanceLedgerEntry rows. The ledger entries remain the source
    // of truth; this field is only for fast reads and is kept in sync inside
    // the same transaction as every ledger write.
    advanceBalance: { type: Number, default: 0 },
    // Phase D-1A: independent of isActive (same reasoning as Customer.js) -
    // isActive is untouched by Archive/Restore.
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    archiveReason: { type: String },
    restoredAt: { type: Date },
    restoredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    restoreReason: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

buyerSchema.index({ name: 'text', businessName: 'text', phone: 'text', email: 'text' });

module.exports = mongoose.model('Buyer', buyerSchema);
