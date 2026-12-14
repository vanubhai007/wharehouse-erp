const mongoose = require('mongoose');
const { STOCK_MATCH_TYPES, WHATSAPP_ALERT_STATUS } = require('../config/constants');

// Lead-to-Stock Availability Alert feature. One document per (inquiry, item,
// stock-event) match found by stockMatchService - this is the authoritative
// dedupe + delivery log, kept separate from SalesInquiry (which only carries
// a denormalized "current best match" for list display). See
// expenseController.buildDedupeKey for the same dedupe-key precedent this
// model's `dedupeKey` field follows.
const stockAvailabilityAlertSchema = new mongoose.Schema(
  {
    inquiry: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesInquiry', required: true, index: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', required: true, index: true },

    matchType: { type: String, enum: STOCK_MATCH_TYPES, required: true },
    matchReason: { type: String, required: true },
    needsManualReview: { type: Boolean, default: false },

    quantityRequested: { type: Number, required: true, min: 0 },
    quantityAvailable: { type: Number, required: true, min: 0 },

    // Hash of (inquiry, item, the item's updatedAt at match time) - a unique
    // index prevents the same inquiry/item/stock-event combination from
    // generating a second alert. Deliberately does NOT include a "now"
    // timestamp, so retrying the same event is naturally idempotent.
    dedupeKey: { type: String, required: true },

    dashboardAlertAt: { type: Date, default: Date.now },

    whatsapp: {
      status: { type: String, enum: WHATSAPP_ALERT_STATUS, default: 'NotSent' },
      sentAt: { type: Date },
      attempts: { type: Number, default: 0 },
      lastError: { type: String }, // sanitized - never a raw provider payload or credential
    },
  },
  { timestamps: true }
);

stockAvailabilityAlertSchema.index({ dedupeKey: 1 }, { unique: true });
stockAvailabilityAlertSchema.index({ inquiry: 1, item: 1 });

module.exports = mongoose.model('StockAvailabilityAlert', stockAvailabilityAlertSchema);
