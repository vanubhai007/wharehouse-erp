const mongoose = require('mongoose');
const { PAYMENT_STATUS } = require('../config/constants');

const lineItemSchema = new mongoose.Schema(
  {
    description: { type: String, required: true },
    sku: { type: String },
    quantity: { type: Number, required: true, min: 1, default: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    gstPercent: { type: Number, default: 0, min: 0 },
    taxableAmount: { type: Number, required: true },
    gstAmount: { type: Number, required: true },
    lineTotal: { type: Number, required: true },
    // Phase 1B (schema-only, additive): populated only for a Multi-Owner
    // Combined Invoice line - absent on every existing/legacy single-line
    // invoice, which continues to rely solely on the top-level `item`/
    // `saleProposal` fields below exactly as before. `owner` is a
    // snapshot taken once at creation time (per the approved Decision 4/
    // 1.2 business rule) and is never re-derived from the Item's current
    // owner later, even if the Item is later transferred. `hsnCode` is
    // likewise a point-in-time snapshot of Item.hsnCode (see models/Item.js) -
    // editing an Item's HSN/SAC later never alters an already-issued
    // invoice's stored line. None of these three fields are read or
    // written by any existing controller yet (that is Phase 2+, not this
    // phase) - this is purely the schema shape they will use.
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item' },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
    saleProposal: { type: mongoose.Schema.Types.ObjectId, ref: 'SaleProposal' },
    hsnCode: { type: String },
  },
  { _id: false }
);

// Snapshots of seller/buyer details are stored on the invoice itself so a
// later change to the Customer/Buyer/Settings record never alters a
// previously issued invoice.
const invoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, required: true, unique: true, index: true },
    type: { type: String, enum: ['Invoice', 'Quotation'], default: 'Invoice' },

    saleProposal: { type: mongoose.Schema.Types.ObjectId, ref: 'SaleProposal' },
    // Phase 1B (schema-only): `required: true` removed so a future
    // Multi-Owner Combined Invoice (lineItems.length > 1, each with its
    // own `item`) can omit this top-level field entirely - every existing
    // single-line invoice already has it set and is completely unaffected
    // by loosening a requirement (nothing stops supplying it; nothing new
    // is required of existing writers). No controller yet creates an
    // invoice with this field omitted - that is Phase 2+, not this phase.
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item' },
    // Phase 1B (schema-only): the full set of Owner SaleProposals this
    // invoice spans, for a Multi-Owner Combined Invoice - absent (or a
    // single-entry array, equivalently unused) on every existing invoice,
    // which continues to rely solely on the singular `saleProposal` above.
    saleProposals: [{ type: mongoose.Schema.Types.ObjectId, ref: 'SaleProposal' }],
    // Phase INV-C: top-level denormalized mirror of lineItems[0].quantity
    // (this model still has exactly one line item per invoice - see
    // lineItemSchema.quantity, which already existed) - kept here, at the
    // same level as `item` above, so Dispatch's own quantity can be
    // validated against it without populating/indexing into lineItems.
    // Always kept equal to lineItems[0].quantity by whatever creates the
    // invoice; never independently editable.
    quantity: { type: Number, default: 1, min: 1 },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer', required: true },
    // Phase F: internal-tracking-only snapshot of the sold item's owner
    // Customer's linked Sales Agent, taken at invoice-creation time and
    // never recomputed later (same historical-safety principle as
    // buyerSnapshot/seller above) - a later change to the Customer's agent
    // never alters an already-issued invoice. Deliberately NOT the same
    // thing as, and never used to derive, AgentCommission.agent (which
    // remains driven exclusively by Item.salesAgent, unchanged by this
    // phase). Internal data only - never rendered on the printed invoice.
    salesAgent: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesAgent' },

    seller: {
      name: String,
      address: String,
      gstin: String,
      phone: String,
      email: String,
    },
    // Phase G: Invoice Branding snapshot - everything the printed invoice
    // needs beyond `seller` above, captured once at creation time from the
    // Admin Settings that existed at that moment and never recomputed
    // later (same historical-safety principle as `seller`/`buyerSnapshot`/
    // Phase F `salesAgent`). Entirely optional/absent on any invoice
    // created before this field existed - the PDF renderer treats a
    // missing companySnapshot (or any missing field within it) as "nothing
    // to show for that item", never as an error and never backfilled.
    companySnapshot: {
      pan: String,
      logoUrl: String,
      bankDetails: {
        accountName: String,
        accountNumber: String,
        ifsc: String,
        bankName: String,
        branch: String,
      },
      upiQrUrl: String,
      authorizedSignatureUrl: String,
      footerText: String,
    },
    buyerSnapshot: {
      name: String,
      address: String,
      gstin: String,
      phone: String,
      email: String,
    },

    invoiceDate: { type: Date, required: true, default: Date.now },
    dueDate: { type: Date },
    validUntil: { type: Date }, // quotations only

    lineItems: [lineItemSchema],

    subtotal: { type: Number, required: true },
    discountTotal: { type: Number, default: 0 },
    taxableAmount: { type: Number, required: true },
    gstAmount: { type: Number, required: true },
    grandTotal: { type: Number, required: true },

    amountPaid: { type: Number, default: 0 },
    paymentStatus: { type: String, enum: PAYMENT_STATUS, default: 'Unpaid' },

    // Cancel/Void (Phase 12a): the record is never deleted or rewritten.
    // Cancelled applies to a Quotation only (non-binding, no financial
    // side effects to reverse); Void applies to a real Invoice. Voiding a
    // real Invoice intentionally does NOT cascade into reverting
    // Item.status, SaleProposal.status, any AgentCommission, or any
    // Settlement created from this sale - see invoiceController.voidInvoice
    // and the Phase 12a final report for why that cascade is out of scope.
    status: { type: String, enum: ['Active', 'Cancelled', 'Void'], default: 'Active' },
    cancelReason: { type: String },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    cancelledAt: { type: Date },
    voidReason: { type: String },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    voidedAt: { type: Date },

    termsAndConditions: { type: String },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

invoiceSchema.virtual('balanceDue').get(function () {
  return Math.max((this.grandTotal || 0) - (this.amountPaid || 0), 0);
});
invoiceSchema.set('toJSON', { virtuals: true });

module.exports = mongoose.model('Invoice', invoiceSchema);
