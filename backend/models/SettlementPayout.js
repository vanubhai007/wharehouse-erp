const mongoose = require('mongoose');

// Phase 5 (Owner Settlement Workflow): one entry per actual payout event
// against a Settlement - the complete, permanent history of "how much
// was paid out, when, by what method, and by whom," supporting partial
// and multiple payouts against the same Settlement record. Never edited
// or deleted once created, mirroring every other append-only ledger in
// this codebase (OwnerRentPayment, PaymentAllocation). A Settlement
// itself stays ONE record per SaleProposal (unchanged unique index) -
// this is what actually allows that one record to be paid out in several
// partial installments rather than requiring one Settlement per
// installment.
const settlementPayoutSchema = new mongoose.Schema(
  {
    settlement: { type: mongoose.Schema.Types.ObjectId, ref: 'Settlement', required: true, index: true },
    amount: { type: Number, required: true, min: 0.01 },
    mode: { type: String, enum: ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'], default: 'Bank Transfer' },
    date: { type: Date, required: true, default: Date.now },
    referenceNumber: { type: String },
    notes: { type: String },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

settlementPayoutSchema.index({ settlement: 1, date: -1 });

module.exports = mongoose.model('SettlementPayout', settlementPayoutSchema);
