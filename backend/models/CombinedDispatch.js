const mongoose = require('mongoose');
const fileSchema = require('./shared/fileSchema');
const { DISPATCH_STATUS } = require('../config/constants');

// Phase 6 (Combined Dispatch Workflow): one Buyer-facing master dispatch
// document for a Multi-Owner Combined Invoice (or an ordinary legacy
// single-owner invoice - both work identically here, same as every other
// Phase 2+ feature). Carries its own master status/date/delivery fields,
// but internally wraps N ordinary Dispatch documents (`dispatches` below)
// - one per (SaleProposal, Item) pair on the invoice - so every existing
// single-item Dispatch creation/status-transition/stock/Expense-logging
// rule in dispatchController.js is reused completely unmodified, just
// invoked once per item instead of once per request. Stock is never
// touched here at all, exactly like the ordinary Dispatch model it wraps
// - it was already fully allocated/decremented at proposal time.
const combinedDispatchSchema = new mongoose.Schema(
  {
    dispatchNumber: { type: String, required: true, unique: true },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true, unique: true, index: true },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer', required: true },

    // Every underlying ordinary Dispatch this Combined Dispatch created -
    // each keeps its own full item/saleProposal/quantity detail (Owner-
    // wise and Item-wise traceability), exactly as that model already
    // provides; nothing new needed on Dispatch itself for this.
    dispatches: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Dispatch' }],

    deliveryAddress: { type: String, required: true },
    deliveryContactName: { type: String },
    deliveryContactPhone: { type: String },

    transporterName: { type: String },
    trackingReference: { type: String },

    status: { type: String, enum: DISPATCH_STATUS, default: 'Pending' },

    scheduledDate: { type: Date },
    dispatchedDate: { type: Date },
    deliveredDate: { type: Date },

    // The combined shipment's total - the authoritative figure for this
    // one Buyer-facing dispatch. Split across underlying ordinary
    // Dispatches/Items proportionally by quantity for each one's own
    // Outbound Logistics Expense entry (see markCombinedDispatched) -
    // Expense.item is required, so the total cannot be logged against no
    // item at all; this is the simplest defensible split basis, not a
    // claim of precise per-item freight allocation.
    outboundLogisticsCost: { type: Number, default: 0, min: 0 },

    deliveryProof: [fileSchema],
    deliveryConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    notes: { type: String },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('CombinedDispatch', combinedDispatchSchema);
