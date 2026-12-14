const mongoose = require('mongoose');

// Tracks money owed BACK from an Owner (Customer) after a Settled
// Settlement is reversed (Phase 12a.2, Day 2). Entirely separate from
// Settlement itself - the original settlement/payout record is never
// edited or deleted; this is an independent ledger of what's owed and
// what has actually been received back. A settlement reversal is never,
// by itself, proof that cash was recovered - this model is exactly the
// record of whether/how much actually was, via its append-only receipts.
//
// Structurally identical to AgentCommissionRecovery (Day 1) by design, but
// kept as a completely separate model/collection/API - never shared code
// paths, never conflated with Agent Commission Recovery. `owner` refs
// `Customer` because that is the actual model Settlement.owner itself
// references (confirmed by inspecting backend/models/Settlement.js), not
// assumed. No Owner/Customer login or self-service portal exists in this
// system, and none is introduced here.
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

const ownerSettlementRecoverySchema = new mongoose.Schema(
  {
    settlement: { type: mongoose.Schema.Types.ObjectId, ref: 'Settlement', required: true, unique: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    recoveryAmountDue: { type: Number, required: true, min: 0.01 },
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

ownerSettlementRecoverySchema.index({ owner: 1, status: 1 });

module.exports = mongoose.model('OwnerSettlementRecovery', ownerSettlementRecoverySchema);
