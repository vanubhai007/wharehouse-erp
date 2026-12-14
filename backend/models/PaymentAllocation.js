const mongoose = require('mongoose');

// Phase 4 (Buyer Payment Allocation): how much of a specific received
// Buyer Payment is earmarked for a specific Owner SaleProposal linked to
// that Payment's Invoice (a Multi-Owner Combined Invoice, or an ordinary
// legacy single-owner invoice - both work identically here, since an
// Invoice always has at least one SaleProposal either way). Entirely
// separate from Owner Settlement (models/Settlement.js) - allocating a
// payment to an owner never, by itself, means that owner has been paid
// out; it only earmarks received Buyer money against their share of the
// sale. Buyer Payment and Owner Settlement remain two independent
// transactions, exactly as every earlier phase's approved design requires.
//
// Append-only: a reallocation never edits or deletes an existing row - it
// creates a NEW row (the full new amount for this (payment, saleProposal)
// pair, not a delta) and flips the OLD row's status to 'Superseded' in
// the same transaction, so "what was allocated and when, and why it
// changed" remains a complete, permanent history forever.
const paymentAllocationSchema = new mongoose.Schema(
  {
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', required: true, index: true },
    saleProposal: { type: mongoose.Schema.Types.ObjectId, ref: 'SaleProposal', required: true, index: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
    amount: { type: Number, required: true, min: 0.01 },
    status: { type: String, enum: ['Active', 'Superseded'], default: 'Active' },
    // The allocation this one replaces, if any - never set on an
    // original allocation, always set on a reallocation.
    supersedes: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentAllocation' },
    supersededAt: { type: Date },
    // Mandatory for a reallocation (enforced in the controller, not the
    // schema - same convention as every other conditional-reason field in
    // this app, e.g. Settlement's own reversalReason); optional/absent on
    // an original allocation.
    reason: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// Partial unique index: at most one Active allocation per (payment,
// saleProposal) pair - a reallocation must supersede (flip the old row to
// Superseded in the same transaction) rather than ever having two Active
// rows counting toward the same pair's balance at once. Same proven
// pattern as Settlement/AgentCommission's own partial unique indexes
// (see those models' own comments for the empirically-confirmed
// $ne/partialFilterExpression limitation this sentinel-style enum avoids).
paymentAllocationSchema.index(
  { payment: 1, saleProposal: 1 },
  { unique: true, partialFilterExpression: { status: 'Active' } }
);

module.exports = mongoose.model('PaymentAllocation', paymentAllocationSchema);
