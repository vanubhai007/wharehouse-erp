const mongoose = require('mongoose');
const fileSchema = require('./shared/fileSchema');
const { PAYMENT_DIRECTION } = require('../config/constants');

const paymentSchema = new mongoose.Schema(
  {
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', index: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', index: true },
    direction: { type: String, enum: PAYMENT_DIRECTION, required: true }, // Receivable (from buyer) | Payable (to owner)
    amount: { type: Number, required: true, min: 0.01 },
    date: { type: Date, required: true, default: Date.now },
    mode: { type: String, enum: ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'], default: 'Bank Transfer' },
    referenceNumber: { type: String },
    proof: [fileSchema],
    notes: { type: String },
    // De-duplication key: same invoice + direction + date + amount +
    // reference is treated as a likely duplicate and rejected unless forced
    // (mirrors Expense.dedupeKey).
    dedupeKey: { type: String, index: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // Void (Phase 12a): the record is never deleted or rewritten - voiding
    // only flips status and reverses its downstream effects (invoice
    // balance, buyer advance ledger) in paymentController.voidPayment.
    status: { type: String, enum: ['Active', 'Void'], default: 'Active' },
    voidReason: { type: String },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    voidedAt: { type: Date },
    // Phase 4 (Buyer Payment Allocation): a denormalized running total of
    // every Active PaymentAllocation against this exact payment -
    // maintained ONLY via an atomic findOneAndUpdate + $expr cap check in
    // paymentAllocationController (never via a separate read-sum-then-
    // write, which cannot be made race-free across two concurrent
    // requests). This is what makes "cannot allocate beyond the actual
    // received amount" safe under real concurrency - two simultaneous
    // allocation attempts against the SAME payment now hit MongoDB's own
    // write-conflict detection on this one field and are naturally
    // serialized (session.withTransaction retries the loser), rather than
    // both reading a stale sum of 0 and both incorrectly succeeding.
    // Absent/0 on every payment that predates this phase - never read by
    // anything outside Payment Allocation.
    allocatedAmount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Payment', paymentSchema);
