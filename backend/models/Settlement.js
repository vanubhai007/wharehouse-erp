const mongoose = require('mongoose');

// Phase 1B (schema-only, additive): one entry per Item within an Owner-
// consolidated multi-item settlement (Multi-Owner Combined Invoice). Never
// populated by any existing controller yet (Phase 2+) - every current
// settlement leaves this array absent/empty and continues to use the
// singular `item`/`salePrice`/`totalItemCost`/`commissionAmount`/
// `ownerPayable` fields below exactly as before. The existing partial
// unique index on `saleProposal` (below) already means exactly "one
// consolidated settlement per Owner-proposal" regardless of how many
// items that proposal covers - confirmed to need no change for this.
const settlementItemEntrySchema = new mongoose.Schema(
  {
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', required: true },
    salePrice: { type: Number, required: true },
    totalItemCost: { type: Number, required: true },
    commissionAmount: { type: Number, required: true },
    ownerPayable: { type: Number, required: true },
  },
  { _id: false }
);

// Item-wise / sale-wise settlement record: how much the owner is paid out
// after commission, computed once a sale is invoiced. One settlement per
// sale proposal - creating a second one for the same proposal is blocked
// in the controller to prevent duplicate payouts.
const settlementSchema = new mongoose.Schema(
  {
    saleProposal: { type: mongoose.Schema.Types.ObjectId, ref: 'SaleProposal', required: true },
    // Phase 1B (schema-only): `required: true` removed - an Owner-
    // consolidated multi-item settlement (see `items` below) has no single
    // "the item" to put here. Every existing single-item settlement
    // already has this set and is unaffected by loosening the requirement.
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item' },
    // Phase 1B (schema-only): absent/empty on every existing settlement.
    items: [settlementItemEntrySchema],
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },

    salePrice: { type: Number, required: true },
    totalItemCost: { type: Number, required: true },
    commissionBasis: { type: String, enum: ['Sale Price', 'Margin'], default: 'Sale Price' },
    commissionType: { type: String, enum: ['percent', 'fixed'], required: true },
    commissionRate: { type: Number, required: true }, // percent value or fixed amount, per commissionType
    commissionAmount: { type: Number, required: true },

    ownerPayable: { type: Number, required: true },
    // Phase 5 (Owner Settlement Workflow): cumulative amount actually paid
    // out so far, across every SettlementPayout for this settlement -
    // maintained ONLY via an atomic findOneAndUpdate + $expr cap check in
    // settlementController (never a separate read-sum-then-write), same
    // race-free rationale as Payment.allocatedAmount/SaleProposal.allocatedAmount
    // (Phase 4). 0 on every existing settlement - a legacy settlement
    // already fully paid out via the old single-shot markSettled had no
    // such field at all; its status alone ('Settled') remains the
    // authoritative signal for that case, unchanged.
    amountSettled: { type: Number, default: 0, min: 0 },
    // 'Partially Settled' is new (Phase 5) - every existing settlement
    // already has 'Pending'/'Settled'/'Reversed' and is unaffected.
    status: { type: String, enum: ['Pending', 'Partially Settled', 'Settled', 'Reversed'], default: 'Pending' },
    settledAt: { type: Date },
    settledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    paymentReference: { type: String },
    notes: { type: String },
    // Reversal (Phase 12a): only a Pending settlement can be reversed - see
    // settlementController.reverseSettlement. A Settled one has already
    // created a real Payable Payment record (the owner payout); this
    // codebase has no vendor/owner recovery ledger to safely represent that
    // money being owed back, so reversing a Settled settlement is
    // intentionally not supported yet, the same gap as AgentCommission's
    // Paid-commission case.
    reversalReason: { type: String },
    reversedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reversedAt: { type: Date },

    // Sentinel field (Phase 12a.5) backing the partial unique index below.
    // `$ne`/`$nin`/`$or` are not supported in a partialFilterExpression on
    // MongoDB (confirmed empirically against 8.0.39 - the original
    // `{status:{$ne:'Reversed'}}` filter throws "Expression not supported
    // in partial index: $not" and was, in fact, never successfully created
    // in any environment). True on every active (non-Reversed) record;
    // explicitly unset (never merely set to false) by
    // settlementController.reverseSettlement in the same save/transaction
    // as the status flip, for both the Pending and Settled reversal paths.
    //
    // Deliberately NO schema-level `default` here. Mongoose re-applies a
    // path's default on every document hydration (every find/findById),
    // not only at creation - so a `default:true` would make Mongoose
    // report `true` for an already-reversed record forever after, even
    // though the raw stored document (and the index, which reads raw BSON
    // directly) correctly has the field absent. Verified empirically
    // during Phase 12a.5. `createSettlement` sets this field to `true`
    // explicitly at creation instead.
    activeForDuplicateCheck: { type: Boolean },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// Partial unique index (Phase 12a.5): one record with
// activeForDuplicateCheck:true per sale proposal - equivalent to "one
// non-Reversed settlement per proposal" as long as reverseSettlement keeps
// the sentinel field in sync, verified empirically to behave correctly
// (an unset or false field is excluded from the index entirely, so any
// number of Reversed records can share a saleProposal). Deploying against
// a database still carrying the old plain unique index, OR the previous,
// never-successfully-created $ne version, requires dropping whatever index
// exists there first - see the Phase 12a.4/12a.5 reports. Existing
// documents created before this field existed will not have it backfilled
// automatically (see Phase 12a.5 final report).
settlementSchema.index(
  { saleProposal: 1 },
  { unique: true, partialFilterExpression: { activeForDuplicateCheck: true } }
);

module.exports = mongoose.model('Settlement', settlementSchema);
