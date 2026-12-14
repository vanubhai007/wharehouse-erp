const mongoose = require('mongoose');
const fileSchema = require('./shared/fileSchema');
const { ITEM_STATUS } = require('../config/constants');

const statusHistoryEntrySchema = new mongoose.Schema(
  {
    from: { type: String },
    to: { type: String, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    changedByName: { type: String },
    remarks: { type: String },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

// Phase INV-B: one record per physical stock-in event for a 'Batch'-tracked
// (grouped) item. Each batch's own unitCost/quantity is permanent history -
// never overwritten or recomputed (Actual Batch-wise Cost, never a weighted
// average - see services/costService.js). remainingQuantity starts equal to
// quantity and will only ever be decremented by a future phase's FIFO
// consumption logic (explicitly out of scope here - INV-B never decrements
// it, so remainingQuantity === quantity for every batch created in this
// phase). batchId is a human-readable id (BATCH-00001, via the same
// generateId convention as every other entity in this codebase), kept
// alongside Mongoose's own default _id rather than replacing it.
const purchaseBatchEntrySchema = new mongoose.Schema(
  {
    batchId: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    remainingQuantity: { type: Number, required: true, min: 0 },
    unitCost: { type: Number, required: true, min: 0 },
    purchaseDate: { type: Date },
    purchaseSource: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

// Tracks which storage location an item occupied and for how long, so
// rental can be calculated even after the item moves or is dispatched.
const locationHistoryEntrySchema = new mongoose.Schema(
  {
    location: { type: mongoose.Schema.Types.ObjectId, ref: 'WarehouseLocation', required: true },
    areaSqFt: { type: Number, required: true },
    // Snapshotted from the location (or Settings default) at the moment this
    // occupancy started. Never recomputed later, so a location's rate being
    // edited afterward cannot change already-recorded rental history.
    ratePerSqFtPerMonth: { type: Number },
    startDate: { type: Date, required: true },
    endDate: { type: Date }, // null = currently occupying
  },
  { _id: false }
);

const itemSchema = new mongoose.Schema(
  {
    itemId: { type: String, required: true, unique: true, index: true },
    sku: { type: String, trim: true, index: true },
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    description: { type: String },
    brand: { type: String },
    model: { type: String },
    serialNumber: { type: String, index: true },
    // Phase 1B (schema-only, additive): optional GST HSN/SAC code, snapshotted
    // into an Invoice/SaleProposal line item at sale time (see
    // models/Invoice.js's lineItemSchema.hsnCode and SaleProposal.js's
    // proposalItemEntrySchema.hsnCode) - editing this later never alters any
    // already-issued invoice's own stored snapshot. Format/mandatory-ness is
    // explicitly pending accountant confirmation (Phase 1B design doc) - no
    // validation is enforced here yet. Absent on every existing Item.
    hsnCode: { type: String },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
    // Optional attribution: which Sales Agent these goods are assigned to.
    // Commission is never calculated merely because this is set - only once
    // the sale is confirmed (see AgentCommission/agentCommissionController).
    salesAgent: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesAgent' },

    trackingType: { type: String, enum: ['Serialized', 'Batch'], default: 'Serialized' },
    // Phase INV-B: for a 'Batch' item with purchaseBatches, this is a
    // DERIVED total - always kept equal to the sum of every batch's
    // remainingQuantity by itemController's batch-append logic, never set
    // directly from a creation/update request for such an item. Preserved,
    // unchanged in meaning, for a 'Serialized' item or any legacy 'Batch'
    // item with no purchaseBatches at all (backward compatibility).
    quantity: { type: Number, default: 1, min: 0 },
    unit: { type: String, default: 'pcs' },

    // Phase INV-B: present only for a 'Batch'-tracked, grouped item.
    // Deliberately NOT unique at the schema level - see the model-level
    // comment below (groupKey) for why a uniqueness index is proposed, not
    // applied, in this phase.
    purchaseBatches: [purchaseBatchEntrySchema],
    // Phase INV-B: Owner + normalized Name/Category/Brand + Length/Width/
    // Height + Condition, joined into one opaque lookup string by
    // utils/itemGrouping.js's buildItemGroupKey - computed and stored by
    // itemController.createItem at creation time (never recomputed on
    // read), so grouping lookups are a single indexed equality query. Only
    // ever set for a 'Batch'-tracked item; a 'Serialized' item (or a legacy
    // 'Batch' item predating this phase) simply has this field absent.
    //
    // PROPOSED, NOT APPLIED (see the INV-B follow-up report's approved
    // index design - still explicitly not created without separate
    // approval, per instruction):
    //   itemSchema.index(
    //     { groupKey: 1 },
    //     { unique: true, partialFilterExpression: { groupKeyActive: true } }
    //   );
    // NOTE: the INV-B final report's first draft of this proposal used
    // `isArchived: { $ne: true }` directly in the filter - corrected here.
    // MongoDB partial index filters do not support $ne/$nin/$or/$not (see
    // models/AgentCommission.js's own comment on this exact, already
    // empirically-confirmed limitation), so this instead reuses that
    // model's proven sentinel-boolean pattern via groupKeyActive below.
    // Without the index, the transaction-based read-then-write in
    // itemController.createItem narrows but does not fully close a race
    // between two concurrent "first ever item in a brand-new group"
    // requests.
    groupKey: { type: String, index: true },
    // Backs the proposed index above - mirrors AgentCommission's own
    // activeForDuplicateCheck exactly, including deliberately having NO
    // schema default: a `default: true` would make Mongoose report `true`
    // on every hydration (every find/findById) of an archived grouped
    // item, even though the raw stored BSON correctly has the field unset
    // - only archiveItem/restoreItem ever set or unset this, explicitly,
    // via `= undefined` before save() (the same proven technique
    // agentCommissionController.reverseCommission already uses, which
    // Mongoose translates into a real $unset). Only ever meaningful for a
    // 'Batch'-tracked item with a groupKey - a 'Serialized' item or a
    // legacy 'Batch' item predating this phase simply never has it set.
    groupKeyActive: { type: Boolean },

    purchaseSource: { type: String },
    purchaseDate: { type: Date },
    // Phase INV-B: for a 'Batch' item, this is the unit cost of the item's
    // FIRST/opening batch only - set once at creation and never overwritten
    // by a later restock (which creates its own, separate purchaseBatches
    // entry with its own unitCost instead). Preserved purely for backward
    // compatibility with every legacy-item and Serialized-item read path
    // that still expects a single flat cost figure on the Item itself.
    purchaseCost: { type: Number, required: true, min: 0 },
    estimatedResaleValue: { type: Number, min: 0 },
    // Printed on item stickers (see Sticker Generator) - never hardcoded on
    // the frontend, always read live from this record.
    mrp: { type: Number, min: 0 }, // Maximum Retail Price
    hrMartPrice: { type: Number, min: 0 }, // Actual selling price at HR Mart

    // A new item is immediately sellable on creation; 'Handover Pending'/
    // 'Received'/'In Warehouse'/'Under Refurbishment' remain valid enum
    // values for historical items and for Admin/Warehouse Manager's
    // existing one-step-back correction path (see utils/statusTransition.js).
    status: { type: String, enum: ITEM_STATUS, default: 'Available for Sale' },
    statusHistory: [statusHistoryEntrySchema],

    currentLocation: { type: mongoose.Schema.Types.ObjectId, ref: 'WarehouseLocation' },
    storageAreaSqFt: { type: Number, min: 0 },
    locationHistory: [locationHistoryEntrySchema],

    receivedDate: { type: Date },
    expectedDispatchDate: { type: Date },
    dispatchedDate: { type: Date },

    condition: {
      type: String,
      enum: ['New', 'Good', 'Fair', 'Needs Repair', 'Damaged'],
      default: 'Good',
    },

    // Phase INV-A: optional physical dimensions, always in feet (ft) - a
    // fixed unit, not a stored enum, since no other unit is supported.
    // Independently optional (one, two, all three, or none may be set) -
    // no cross-field requirement. Never read by any existing calculation
    // (purchaseCost, stock status, Lead-to-Stock matching, rental, cost
    // sheet) - purely descriptive, additive data.
    length: { type: Number, min: 0 },
    width: { type: Number, min: 0 },
    height: { type: Number, min: 0 },

    // Item Photo Management (Phase A). mainPhoto is a single embedded
    // sub-document, kept deliberately separate from `photos` rather than a
    // flag on an array entry - every page that needs "the" photo (Item
    // List thumbnail, Sales/Buyer Inquiry lookups) can read it directly
    // with no filtering/ambiguity, and exactly one can ever exist. Both are
    // optional - an existing Item with neither continues to load, save and
    // display exactly as before.
    // Phase B: mainPhoto must be an image, never a document/PDF. Checked via
    // the same Cloudinary URL shape fileRefs.js already relies on elsewhere
    // (an image delivery URL always contains '/image/upload/'; a raw/PDF
    // resource never does) - no new dependency, no mimetype field needed on
    // fileSchema itself.
    mainPhoto: {
      type: fileSchema,
      validate: {
        validator: (photo) => !photo || !photo.url || /\/image\/upload\//.test(photo.url),
        message: 'mainPhoto must be an image file.',
      },
    },
    photos: {
      type: [fileSchema],
      validate: {
        validator: (arr) => !arr || arr.length <= 10,
        message: 'An item may have at most 10 additional photos.',
      },
    },
    documents: [fileSchema],

    qrCodeUrl: { type: String },
    qrCodePublicId: { type: String },
    barcodeValue: { type: String },

    isArchived: { type: Boolean, default: false },
    // Phase D-1A: metadata only - the isArchived boolean above is unchanged
    // (same field, same name, not replaced) and previously had no
    // accompanying reason/actor/timestamp at all.
    archivedAt: { type: Date },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    archiveReason: { type: String },
    restoredAt: { type: Date },
    restoredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    restoreReason: { type: String },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

itemSchema.index({ name: 'text', sku: 'text', serialNumber: 'text', category: 'text' });
itemSchema.index({ owner: 1, status: 1 });
itemSchema.index({ currentLocation: 1 });

module.exports = mongoose.model('Item', itemSchema);
