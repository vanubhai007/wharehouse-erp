const mongoose = require('mongoose');

// Owner Space Rent Management, Phase 1a: a payment the OWNER makes to HR
// Mart for occupied warehouse space - the inverse financial direction from
// Payment.js (Buyer -> HR Mart for goods) and deliberately kept as its own
// model rather than reusing Payment, which is wired deeply into
// Invoice/Buyer-advance-ledger/overpayment logic that has nothing to do
// with this relationship. Also deliberately separate from Settlement (HR
// Mart -> Owner, for sold goods) - Owner Rent Payments, Buyer Payments and
// Owner Settlements are three independent financial flows that must never
// be merged or cross-counted.
//
// Void (same convention as Payment.js/Settlement.js): never deleted or
// rewritten once created - voiding only flips status, so the ledger's
// "Received" total naturally excludes it without losing the historical
// record of what was entered and then reversed.
const ownerRentPaymentSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    amount: { type: Number, required: true, min: 0.01 },
    date: { type: Date, required: true, default: Date.now },
    mode: { type: String, enum: ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'], default: 'Bank Transfer' },
    referenceNumber: { type: String },
    notes: { type: String },
    status: { type: String, enum: ['Active', 'Void'], default: 'Active' },
    voidReason: { type: String },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    voidedAt: { type: Date },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

ownerRentPaymentSchema.index({ owner: 1, date: -1 });

module.exports = mongoose.model('OwnerRentPayment', ownerRentPaymentSchema);
