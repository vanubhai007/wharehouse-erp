const mongoose = require('mongoose');
const fileSchema = require('./shared/fileSchema');
const { EXPENSE_CATEGORIES, PAYMENT_STATUS } = require('../config/constants');

// Item-wise expense entry. Warehouse Rental entries are normally generated
// by the rental calculation service (see services/rentalService.js) rather
// than typed in manually, but manual entry is still allowed for adjustments.
const expenseSchema = new mongoose.Schema(
  {
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', required: true, index: true },
    category: { type: String, enum: EXPENSE_CATEGORIES, required: true },
    amount: { type: Number, required: true, min: 0 },
    date: { type: Date, required: true, default: Date.now },
    vendor: { type: String },
    paymentStatus: { type: String, enum: PAYMENT_STATUS, default: 'Unpaid' },
    notes: { type: String },
    receipts: [fileSchema],
    // De-duplication key: same item + category + date + amount + vendor is
    // treated as a likely duplicate and rejected unless forced.
    dedupeKey: { type: String, index: true },
    isSystemGenerated: { type: Boolean, default: false }, // true for auto rental charges
    // Phase D-1A: replaces the old hard-delete endpoint. isSystemGenerated
    // rows are blocked from archiving exactly as they were blocked from
    // deleting before (see expenseController.archiveExpense).
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    archiveReason: { type: String },
    restoredAt: { type: Date },
    restoredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    restoreReason: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // Final Change Phase, Change 5: written once, by itemController.deleteItem
    // only, at the moment the Item this expense references is permanently
    // deleted - `item` above is deliberately left pointing at that
    // now-gone ObjectId forever (same precedent as AuditLog.entityId
    // outliving its subject) rather than being nulled out, so this stays
    // undefined for every expense whose item is still alive. A read path
    // that populates `item` and gets back null should fall back to this
    // for display instead of showing a blank.
    itemSnapshot: {
      itemId: { type: String },
      name: { type: String },
      category: { type: String },
      brand: { type: String },
      owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
    },
  },
  { timestamps: true }
);

expenseSchema.index({ item: 1, category: 1, date: 1 });

module.exports = mongoose.model('Expense', expenseSchema);
