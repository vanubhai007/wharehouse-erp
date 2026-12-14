const mongoose = require('mongoose');

// Phase 1B (schema-only, additive): one entry per Item within an Owner-
// consolidated multi-item proposal (Multi-Owner Combined Invoice, Decision
// 4/1.2 - "one SaleProposal per distinct Owner, not one per Item"). Mirrors
// the existing top-level item/quantity/proposedPrice/discountAmount/
// gstPercent/costSnapshot fields below exactly in shape, just per-line
// instead of once. Never populated by any existing controller yet (that is
// Phase 2+) - every current proposal leaves this array absent/empty and
// continues to use the singular fields exactly as before.
const proposalItemEntrySchema = new mongoose.Schema(
  {
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', required: true },
    quantity: { type: Number, default: 1, min: 1 },
    proposedPrice: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    gstPercent: { type: Number, default: 0, min: 0 },
    hsnCode: { type: String },
    costSnapshot: {
      baseCost: { type: Number, default: 0 },
      rental: { type: Number, default: 0 },
      refurbishment: { type: Number, default: 0 },
      marketing: { type: Number, default: 0 },
      logistics: { type: Number, default: 0 },
      other: { type: Number, default: 0 },
      totalCost: { type: Number, default: 0 },
    },
  },
  { _id: false }
);

// A sale proposal captures the commercial terms for selling a specific item
// to a specific buyer, together with a cost snapshot so margin is visible
// to authorized staff before it goes for owner approval.
const saleProposalSchema = new mongoose.Schema(
  {
    proposalNumber: { type: String, required: true, unique: true },
    // Phase 1B (schema-only): `required: true` removed - an Owner-
    // consolidated multi-item proposal (see `items` below) has no single
    // "the item" to put here and instead populates `items`. Every existing
    // single-item proposal already has this set and is unaffected by
    // loosening the requirement. No controller yet creates a proposal with
    // this omitted - that is Phase 2+, not this phase.
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', index: true },
    // Phase 1B (schema-only): snapshotted once at creation time for a
    // multi-item Owner-consolidated proposal, per the approved business
    // rule that Owner mapping must never be re-derived from an Item's
    // current owner later. Absent on every existing single-item proposal,
    // which continues to derive the owner via `item.owner` exactly as
    // every existing controller already does today.
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
    // Phase 1B (schema-only): absent/empty on every existing proposal.
    items: [proposalItemEntrySchema],
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer', required: true },

    // Phase INV-C: the quantity being proposed from a 'Batch'-tracked,
    // grouped item (always 1 for a 'Serialized' item, and for every
    // proposal that predates this phase - this field's own schema default
    // already guarantees that for anything never explicitly set). Reserved
    // via a real StockAllocation/FIFO draw against the item's purchase
    // batches at proposal-creation time (see services/stockAllocationService.js) -
    // never a status-flag-only "reservation" the way a Serialized item's
    // sale already worked before this phase.
    quantity: { type: Number, default: 1, min: 1 },
    // proposedPrice is a PER-UNIT price (matches Invoice.lineItems[].unitPrice
    // and how createQuotation already treats its own unitPrice/quantity
    // pair) - the deal's total goods value is proposedPrice * quantity,
    // net of the flat (not per-unit) discountAmount below. For every
    // existing quantity=1 proposal this is numerically identical to the
    // pre-INV-C behavior (proposedPrice already meant "the whole deal"
    // when quantity was always implicitly 1), so no historical proposal's
    // stored value changes meaning.
    //
    // Phase 1B (schema-only): `required: true` removed - same reasoning
    // as `item` above, a multi-item Owner-consolidated proposal has no
    // single "the price" either; every per-item price lives in `items[]`
    // instead. Every existing single-item proposal already has this set
    // and is unaffected by loosening the requirement.
    proposedPrice: { type: Number, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    gstPercent: { type: Number, default: 0, min: 0 },
    // Optional, client-supplied (Phase INV-C) - lets a retried create
    // request be recognized as "the same request" and return the
    // already-created proposal instead of reserving stock twice (see
    // createProposal's own lookup-before-create). Sparse so every existing
    // and future proposal that never supplies one is unaffected. NOT
    // backed by a unique index in this phase - see the INV-C final
    // report's "database index requirement" section for why a fully
    // concurrency-proof guarantee was deliberately not applied without
    // separate approval, consistent with the groupKeyActive precedent.
    idempotencyKey: { type: String, index: true, sparse: true },

    // Cost snapshot taken from the item's live cost sheet at proposal time
    // (see services/costService.js). Kept here so margin reporting stays
    // accurate even if later expenses are added to the item.
    costSnapshot: {
      baseCost: { type: Number, default: 0 },
      rental: { type: Number, default: 0 },
      refurbishment: { type: Number, default: 0 },
      marketing: { type: Number, default: 0 },
      logistics: { type: Number, default: 0 },
      other: { type: Number, default: 0 },
      totalCost: { type: Number, default: 0 },
    },
    marginAmount: { type: Number, default: 0 },
    marginPercent: { type: Number, default: 0 },

    status: {
      type: String,
      enum: ['Draft', 'Submitted', 'Approval Pending', 'Approved', 'Rejected', 'Converted', 'Cancelled'],
      default: 'Draft',
    },

    requiresApproval: { type: Boolean, default: true },

    // Phase 4 (Buyer Payment Allocation): a denormalized running total of
    // every Active PaymentAllocation against this proposal, across ALL
    // payments - maintained ONLY via an atomic findOneAndUpdate + $expr
    // cap check in paymentAllocationController (never via a separate
    // read-sum-then-write). Same race-free rationale as
    // Payment.allocatedAmount - see that field's own comment. Absent/0 on
    // every proposal that predates this phase.
    allocatedAmount: { type: Number, default: 0, min: 0 },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SaleProposal', saleProposalSchema);
