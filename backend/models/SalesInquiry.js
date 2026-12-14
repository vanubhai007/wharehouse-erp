const mongoose = require('mongoose');
const { SALES_INQUIRY_SOURCE, SALES_INQUIRY_STATUS, INQUIRY_PRIORITY, STOCK_MATCH_TYPES, FOLLOW_UP_OUTCOMES } = require('../config/constants');

// General sales lead/inquiry capture. ALL business and product information
// is entered manually by the user - a product does NOT need to exist in
// inventory (productName/productId are free text, not a ref), and manually
// entered prices (expectedPrice, mrp, hrMartPrice) are never auto-replaced
// by inventory data. A SalesInquiry may optionally reference a registered
// Buyer once linked/converted, but is never required to.
const salesInquirySchema = new mongoose.Schema(
  {
    inquiryNumber: { type: String, required: true, unique: true, index: true },

    // Contact / business information (all manual)
    contactName: { type: String, required: true, trim: true },
    company: { type: String, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    address: { type: String, trim: true },

    buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer' }, // set once linked/converted
    salesAgent: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesAgent' }, // optional Sales Agent attribution

    // Product information (all manual - never required to exist in Inventory)
    productName: { type: String, required: true, trim: true },
    productId: { type: String, trim: true }, // free text reference, not an Item _id
    // Optional convenience link to a real Item (Item Photo Management
    // Phase D - Optional Item Picker). Free-text productName/productId
    // above remain the source of truth and are never required or replaced
    // by this - see resolveOptionalItemRef for how it's validated.
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item' },
    // Structured fields for the stock-matching engine (Lead-to-Stock
    // Availability Alert feature). Optional and additive - legacy inquiries
    // with none of these set simply never produce a flexible match.
    brand: { type: String, trim: true },
    category: { type: String, trim: true },
    model: { type: String, trim: true },
    // Phase INV-D: optional, additive - the new Lead-to-Stock matching rule
    // (Name + Category + Brand + Size) reads these when present. A legacy
    // inquiry (or any inquiry that simply never specifies a size) has none
    // of these set, which the matching engine treats as "cannot be
    // confirmed" for the Size criterion - never as a false match. `model`
    // above is preserved exactly as-is (still stored, still displayed) but
    // is no longer read by the matching engine itself.
    length: { type: Number, min: 0 },
    width: { type: Number, min: 0 },
    height: { type: Number, min: 0 },
    specifications: { type: String, trim: true },
    quantity: { type: Number, default: 1, min: 0.01 },
    expectedPrice: { type: Number, min: 0 }, // expected price / budget
    mrp: { type: Number, min: 0 },
    hrMartPrice: { type: Number, min: 0 },

    source: { type: String, enum: SALES_INQUIRY_SOURCE, default: 'Other' },
    status: { type: String, enum: SALES_INQUIRY_STATUS, default: 'New' },
    priority: { type: String, enum: INQUIRY_PRIORITY, default: 'Medium' },

    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    followUpDate: { type: Date },
    notes: { type: String },

    convertedToBuyer: { type: mongoose.Schema.Types.ObjectId, ref: 'Buyer' },
    convertedAt: { type: Date },

    // Lead-to-Stock Availability Alert feature. All fields below are
    // system-managed (written only by stockMatchService / the dedicated
    // follow-up-outcome endpoint - see salesInquiryController's
    // SYSTEM_MANAGED_FIELDS guard), never by the generic create/update body,
    // and are optional so existing/legacy documents are unaffected.
    matchedItem: { type: mongoose.Schema.Types.ObjectId, ref: 'Item' },
    matchType: { type: String, enum: STOCK_MATCH_TYPES },
    matchReason: { type: String },
    needsManualReview: { type: Boolean, default: false },

    followUpOutcome: { type: String, enum: FOLLOW_UP_OUTCOMES },
    followUpAt: { type: Date },
    followUpBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

salesInquirySchema.index({ contactName: 'text', phone: 'text', email: 'text', company: 'text', productName: 'text', productId: 'text' });
salesInquirySchema.index({ status: 1, priority: 1 });

module.exports = mongoose.model('SalesInquiry', salesInquirySchema);
