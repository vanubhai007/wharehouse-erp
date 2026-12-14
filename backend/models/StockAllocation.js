const mongoose = require('mongoose');

// Phase INV-C: the one authoritative record of every quantity ever drawn
// from a specific purchase batch for a specific sale. Item.purchaseBatches
// (INV-B) holds the batches themselves and their running remainingQuantity;
// this model is the per-consumption-event ledger entry that explains WHY a
// batch's remainingQuantity changed - the two together are the complete
// stock ledger. Deliberately NOT a second, independent running-balance
// ledger: nothing here is ever summed to derive "current stock" (that is
// still, exclusively, purchaseBatches[].remainingQuantity / Item.quantity -
// see services/stockAllocationService.js).
//
// A record is never deleted or edited in place once created - reversal
// (proposal cancellation/rejection) flips `status` to 'Reversed' and
// records who/when/why, exactly like AgentCommission/Settlement's own
// Reversed status, rather than removing the historical trace of the
// allocation ever having existed.
const stockAllocationSchema = new mongoose.Schema(
  {
    allocationId: { type: String, required: true, unique: true, index: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', required: true, index: true },
    saleProposal: { type: mongoose.Schema.Types.ObjectId, ref: 'SaleProposal', required: true, index: true },
    // Absent until the sale is actually invoiced (createInvoiceFromProposal
    // attaches it to every one of the proposal's still-Active allocations).
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
    // The business key into Item.purchaseBatches (that sub-schema is
    // `_id: false`, so this string, not a Mongo ObjectId, is how one
    // specific batch is referenced here).
    batchId: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    // Snapshotted from the batch at the moment of allocation - Actual
    // Batch-wise Cost, never recomputed later even if the batch's own
    // unitCost field were ever (it never is) touched after creation.
    unitCost: { type: Number, required: true, min: 0 },
    totalCost: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ['Active', 'Reversed'], default: 'Active' },
    reversedAt: { type: Date },
    reversedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reversalReason: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

stockAllocationSchema.index({ saleProposal: 1, status: 1 });

module.exports = mongoose.model('StockAllocation', stockAllocationSchema);
