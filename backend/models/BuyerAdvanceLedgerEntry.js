const mongoose = require('mongoose');

// Buyer-only advance ledger. Deliberately a separate, Buyer-specific
// collection (not a generic "party" model shared with Customer) so Buyer and
// Customer financial records can never be mixed - structurally, not just by
// convention. Customer/owner-side advances are out of scope for this phase.
//
// Every entry is permanently linked to the invoice whose overpayment created
// it (originInvoice) - this is never an input to any later action, so an
// advance can never be applied to a different invoice or transferred to a
// different buyer. The only actions that exist are the automatic Credit
// written by paymentController.createPayment on an overpayment, and a
// Refund (Debit) that pays the money back out without touching any invoice.
const buyerAdvanceLedgerEntrySchema = new mongoose.Schema(
  {
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer', required: true, index: true },
    originInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    type: { type: String, enum: ['Credit', 'Debit'], required: true },
    // 'Reversal' (Phase 12a): a Debit created when a voided Payment's
    // overpayment credit is reversed - distinct from 'Refund' (money
    // deliberately paid back out to the buyer via buyerAdvanceLedgerController).
    reason: { type: String, enum: ['Overpayment', 'Refund', 'Reversal'], required: true },
    amount: { type: Number, required: true, min: 0.01 },
    // Running balance for this exact {buyer, originInvoice} pair, after this entry.
    balanceAfter: { type: Number, required: true },
    sourcePayment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' },
    notes: { type: String },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

buyerAdvanceLedgerEntrySchema.index({ buyer: 1, originInvoice: 1 });

module.exports = mongoose.model('BuyerAdvanceLedgerEntry', buyerAdvanceLedgerEntrySchema);
