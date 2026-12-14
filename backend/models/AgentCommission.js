const mongoose = require('mongoose');

// Created once a sale is confirmed (the sale proposal has reached Converted,
// i.e. an invoice has been issued) - never merely because an item was
// assigned to an agent (see Item.salesAgent). goodsValue, commissionPercent
// and commissionAmount are frozen at creation time and never recomputed -
// editing an agent's commissionPercent afterward (salesAgentController's
// updateCommission) can never change a record already created here. This is
// the same historical-safety principle already applied to Settlement and
// the Task 1 rental-rate fix.
const agentCommissionSchema = new mongoose.Schema(
  {
    agent: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesAgent', required: true, index: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', required: true },
    // Phase 1B (schema-only, additive): the subset of a multi-item Owner
    // SaleProposal's items that contributed to THIS agent's commission
    // (Decision 1.5 - "Agent-wise commission must be calculated
    // independently... each record must identify... the Item or Item
    // group contributing to its commission"). The existing singular
    // `item` field above is untouched and still required - every existing
    // (single-agent) record keeps using only `item`, exactly as before.
    // `items` is populated only on the future multi-agent creation path
    // (Phase 2+, not this phase) and is absent/empty on every record that
    // predates it. `goodsValue` below keeps its existing meaning but, once
    // that path exists, is scoped to this agent's item subset's total, not
    // necessarily the whole proposal's total.
    items: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Item' }],
    saleProposal: { type: mongoose.Schema.Types.ObjectId, ref: 'SaleProposal', required: true },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
    goodsValue: { type: Number, required: true, min: 0 },
    commissionPercent: { type: Number, required: true, min: 0, max: 100 },
    commissionAmount: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ['Pending', 'Paid', 'Reversed'], default: 'Pending' },
    paidAt: { type: Date },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    paymentReference: { type: String },
    // Reversal (Phase 12a): preserves the original Pending commission as a
    // permanent record rather than deleting/editing it - a corrected
    // commission, if ever needed, is a brand-new document. Reversing a
    // Paid commission is intentionally NOT supported yet (see
    // agentCommissionController.reverseCommission) - this codebase has no
    // agent-recovery/adjustment ledger to safely represent money already
    // paid out and owed back, and Phase 12a does not fabricate one.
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
    // agentCommissionController.reverseCommission in the same
    // save/transaction as the status flip, for both the Pending and Paid
    // reversal paths.
    //
    // Deliberately NO schema-level `default` here. Mongoose re-applies a
    // path's default on every document hydration (every find/findById),
    // not only at creation - so a `default:true` would make Mongoose
    // report `true` for an already-reversed record forever after, even
    // though the raw stored document (and the index, which reads raw BSON
    // directly) correctly has the field absent. Verified empirically
    // during Phase 12a.5. `calculateCommission` sets this field to `true`
    // explicitly at creation instead.
    activeForDuplicateCheck: { type: Boolean },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

agentCommissionSchema.index({ agent: 1, status: 1 });
// Partial unique index (Phase 12a.5, GENERALIZED by Phase 1B): one record
// with activeForDuplicateCheck:true per (saleProposal, agent) pair -
// equivalent to "one non-Reversed commission per proposal PER AGENT" as
// long as reverseCommission keeps the sentinel field in sync (unchanged -
// it operates on one commission document by its own _id, never by this
// index's key shape). An unset or false field is excluded from the index
// entirely, so any number of Reversed records can share a (saleProposal,
// agent) pair, exactly as before.
//
// Phase 1B change, explicitly confirmed and documented per the Phase 1B
// design review: this REPLACES the prior single-field `{saleProposal: 1}`
// unique index, which would have incorrectly blocked a second Sales
// Agent from receiving commission under the same Owner SaleProposal
// (Decision 1.5 - "Agent-wise commission must be calculated
// independently... Commission must not be incorrectly assigned to one
// Agent simply because all Items share one Owner Proposal"). For a
// single-agent proposal (every proposal that exists today, and every one
// that predates Phase 2's not-yet-written multi-agent creation logic),
// this is behaviorally IDENTICAL to the old index - there is only ever
// one distinct `agent` value to collide with, so "one active record per
// (proposal, agent)" is indistinguishable from "one active record per
// proposal." Verified by tests/sentinelDuplicateIndexProtection.test.js
// (updated in this same phase to assert the new compound definition and
// to prove multi-agent documents for one proposal now coexist).
//
// IMPORTANT - NOT done by this schema change, and deliberately not
// attempted here: on any database that already has the OLD single-field
// unique index physically built (any real dev/production deployment that
// predates this phase), Mongoose will NOT automatically drop that old
// index just because this file's definition changed - the old index must
// be explicitly dropped (e.g. `db.agentcommissions.dropIndex('saleProposal_1')`)
// before the new compound index can be built, exactly the same kind of
// explicit index-management step the Phase 12a.4/12a.5 reports already
// document for this same model. This is a real database operation against
// existing data and is out of scope for this phase's "no production
// database operations" safety rule - it is called out here as a required,
// separate, deliberate deployment step, not performed by this change.
agentCommissionSchema.index(
  { saleProposal: 1, agent: 1 },
  { unique: true, partialFilterExpression: { activeForDuplicateCheck: true } }
);

module.exports = mongoose.model('AgentCommission', agentCommissionSchema);
