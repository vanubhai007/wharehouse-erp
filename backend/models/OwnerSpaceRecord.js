const mongoose = require('mongoose');

// Owner Space Rent Management, Phase 1a: append-only history of an Owner's
// (Customer's) manually-confirmed Total Occupied Space + Rent Rate. Never
// edited or deleted once created - a correction is always a NEW record
// (with whatever effectiveDate the correction should actually apply from),
// never a mutation of an old one. This is a deliberately independent
// subsystem from services/rentalService.js (which still computes rent
// per-Item from Item.locationHistory, unchanged, for cost-sheet/margin
// purposes) - this history exists purely to bill the Owner for warehouse
// space, driven entirely by a manually-entered total, never derived from
// individual Item space or sold quantities.
//
// "Current" occupied space/rate for an owner is always DERIVED (the record
// with the latest effectiveDate for that owner, tie-broken by createdAt),
// never cached on Customer itself - so there is nothing to keep in sync
// and no way for it to drift from the real history.
const ownerSpaceRecordSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    occupiedSpaceSqFt: { type: Number, required: true, min: 0 },
    ratePerSqFtPerMonth: { type: Number, required: true, min: 0 },
    // When this space/rate combination starts applying for rent accrual.
    // Never retroactively edited - a mistaken effectiveDate is corrected by
    // creating another new record, not by mutating this one.
    effectiveDate: { type: Date, required: true },
    previousOccupiedSpaceSqFt: { type: Number }, // absent for the very first (registration) record
    previousRatePerSqFtPerMonth: { type: Number },
    reason: { type: String, required: true },
    // true only for the very first record ever created for this owner (at
    // registration) - kept so history views can distinguish "registration"
    // from a later manual update. Purely informational, never read by any
    // calculation.
    isInitial: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

ownerSpaceRecordSchema.index({ owner: 1, effectiveDate: -1 });

module.exports = mongoose.model('OwnerSpaceRecord', ownerSpaceRecordSchema);
