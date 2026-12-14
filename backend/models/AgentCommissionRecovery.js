const mongoose = require('mongoose');

// Tracks money owed BACK from a Sales Agent after a Paid AgentCommission is
// reversed (Phase 12a.2). Entirely separate from AgentCommission itself -
// the original commission/payout record is never edited or deleted; this
// is an independent ledger of what's owed and what has actually been
// received back. A commission reversal is never, by itself, proof that
// cash was recovered - this model is exactly the record of whether/how
// much actually was, via its append-only receipts.
const receiptSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true, min: 0.01 },
    paymentReference: { type: String },
    notes: { type: String },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const agentCommissionRecoverySchema = new mongoose.Schema(
  {
    agentCommission: { type: mongoose.Schema.Types.ObjectId, ref: 'AgentCommission', required: true, unique: true },
    agent: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesAgent', required: true, index: true },
    recoveryAmountDue: { type: Number, required: true, min: 0.01 },
    // Cached running total, kept in sync with `receipts` on every write -
    // same pattern as Buyer.advanceBalance. Never edited directly; derived
    // from summing receipts, which are themselves append-only and never
    // edited or deleted.
    recoveredAmount: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ['Outstanding', 'PartiallyRecovered', 'FullyRecovered', 'Cancelled', 'WrittenOff'],
      default: 'Outstanding',
    },
    reason: { type: String, required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    receipts: [receiptSchema],
    cancelledReason: { type: String },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    cancelledAt: { type: Date },
    writtenOffReason: { type: String },
    writtenOffBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    writtenOffAt: { type: Date },
  },
  { timestamps: true }
);

agentCommissionRecoverySchema.index({ agent: 1, status: 1 });

module.exports = mongoose.model('AgentCommissionRecovery', agentCommissionRecoverySchema);
