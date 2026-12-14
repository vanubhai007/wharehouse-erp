const mongoose = require('mongoose');
const WarehouseLocation = require('../models/WarehouseLocation');
const Item = require('../models/Item');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { calculateItemRental } = require('../services/rentalService');
const { assertNoDependents } = require('../utils/dependencyGuard');

const listLocations = asyncHandler(async (req, res) => {
  // See customerController.listCustomers for why {$ne: true} is used
  // instead of a literal `false` match.
  const filter = { isArchived: { $ne: true } };
  if (req.query.includeArchived === 'true') delete filter.isArchived;
  if (req.query.zone) filter.zone = req.query.zone;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
  const locations = await WarehouseLocation.find(filter).sort({ zone: 1, aisle: 1, rack: 1, bin: 1 });
  res.json({ success: true, data: locations });
});

const createLocation = asyncHandler(async (req, res) => {
  // Phase X (T-05 fix): explicit field list, never a raw req.body spread -
  // isActive/isArchived/archivedAt/archivedBy/archiveReason/restoredAt/
  // restoredBy/restoreReason are deliberately never assignable at
  // creation, mirroring updateLocation's own LOCATION_ARCHIVE_FIELDS
  // protection. A brand-new location always starts at the model's own
  // defaults (isActive: true, isArchived: false).
  const location = await WarehouseLocation.create({
    code: req.body.code,
    warehouseName: req.body.warehouseName,
    zone: req.body.zone,
    aisle: req.body.aisle,
    rack: req.body.rack,
    bin: req.body.bin,
    areaSqFt: req.body.areaSqFt,
    ratePerSqFtPerMonth: req.body.ratePerSqFtPerMonth,
    notes: req.body.notes,
  });
  await recordAudit({ entityType: 'WarehouseLocation', entityId: location._id, action: 'CREATE', user: req.user });
  res.status(201).json({ success: true, data: location });
});

// Phase D-1A: the new archive/restore fields are stripped from the payload
// so this generic update endpoint can never bypass the dedicated, audited,
// mandatory-reason archiveLocation/restoreLocation actions below.
const LOCATION_ARCHIVE_FIELDS = ['isArchived', 'archivedAt', 'archivedBy', 'archiveReason', 'restoredAt', 'restoredBy', 'restoreReason'];

const updateLocation = asyncHandler(async (req, res) => {
  const location = await WarehouseLocation.findById(req.params.id);
  if (!location) throw ApiError.notFound('Location not found');
  const payload = { ...req.body };
  for (const field of LOCATION_ARCHIVE_FIELDS) delete payload[field];
  Object.assign(location, payload);
  await location.save();
  await recordAudit({ entityType: 'WarehouseLocation', entityId: location._id, action: 'UPDATE', user: req.user });
  res.json({ success: true, data: location });
});

// Phase D-1A: replaces the old hard-delete endpoint (findByIdAndDelete,
// which was never audit-logged). Reuses the exact same occupied-location
// guard the old deleteLocation had, now backing an archive instead of a
// delete. isActive is a separate, pre-existing, load-bearing field (read by
// listLocations/getOccupancyMap) and is never touched here.
const archiveLocation = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to archive this location.');

  const occupied = await Item.exists({ currentLocation: req.params.id, isArchived: false });
  if (occupied) throw ApiError.conflict('Cannot archive a location that currently holds inventory');

  const session = await mongoose.startSession();
  let archived;
  try {
    await session.withTransaction(async () => {
      const location = await WarehouseLocation.findById(req.params.id).session(session);
      if (!location) throw ApiError.notFound('Location not found');
      if (location.isArchived) throw ApiError.conflict('This location is already archived.');

      location.isArchived = true;
      location.archivedAt = new Date();
      location.archivedBy = req.user._id;
      location.archiveReason = reason;
      await location.save({ session });

      await recordAudit({
        entityType: 'WarehouseLocation',
        entityId: location._id,
        action: 'ARCHIVE',
        user: req.user,
        remarks: reason,
        session,
      });
      archived = location;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: archived });
});

const restoreLocation = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to restore this location.');

  const session = await mongoose.startSession();
  let restored;
  try {
    await session.withTransaction(async () => {
      const location = await WarehouseLocation.findById(req.params.id).session(session);
      if (!location) throw ApiError.notFound('Location not found');
      if (!location.isArchived) throw ApiError.conflict('This location is not archived.');

      location.isArchived = false;
      location.restoredAt = new Date();
      location.restoredBy = req.user._id;
      location.restoreReason = reason;
      await location.save({ session });

      await recordAudit({
        entityType: 'WarehouseLocation',
        entityId: location._id,
        action: 'RESTORE',
        user: req.user,
        remarks: reason,
        session,
      });
      restored = location;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: restored });
});

// Final Change Phase, Change 4: the owner's decision is that Archive is no
// longer offered as a normal workflow action - this permanently deletes a
// location instead, but only when it has NEVER held any inventory at all
// (currently or historically). Reuses the exact same singleDelete
// permission slot archiveLocation/restoreLocation already used, and the
// same mandatory-reason convention; archiveLocation/restoreLocation
// themselves are left completely intact (still the only way an Admin
// manages a location that already has history, via the Admin-only legacy
// archive view - deleting it is never safe once anything references it).
const deleteLocation = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to delete this location.');

  const location = await WarehouseLocation.findById(req.params.id);
  if (!location) throw ApiError.notFound('Location not found');

  await assertNoDependents(location._id, [
    { model: Item, field: 'currentLocation', label: 'item(s) currently stored here' },
    { model: Item, field: 'locationHistory.location', label: 'item(s) with this location in their history' },
  ], { entityLabel: 'location' });

  await location.deleteOne();
  await recordAudit({ entityType: 'WarehouseLocation', entityId: location._id, action: 'DELETE', user: req.user, remarks: reason, toValue: { code: location.code } });
  res.json({ success: true, message: 'Location deleted' });
});

// Visual warehouse map: every location with its occupied vs available area,
// grouped by zone, based on items whose currentLocation points to it.
const getOccupancyMap = asyncHandler(async (req, res) => {
  const locations = await WarehouseLocation.find({ isActive: true, isArchived: { $ne: true } }).lean();
  const occupiedAgg = await Item.aggregate([
    { $match: { isArchived: false, currentLocation: { $ne: null } } },
    { $group: { _id: '$currentLocation', occupiedAreaSqFt: { $sum: '$storageAreaSqFt' }, itemCount: { $sum: 1 } } },
  ]);
  const occupiedMap = new Map(occupiedAgg.map((o) => [String(o._id), o]));

  const result = locations.map((loc) => {
    const occ = occupiedMap.get(String(loc._id));
    const occupiedAreaSqFt = occ ? occ.occupiedAreaSqFt : 0;
    return {
      ...loc,
      occupiedAreaSqFt,
      availableAreaSqFt: Math.max(loc.areaSqFt - occupiedAreaSqFt, 0),
      occupancyPercent: loc.areaSqFt ? Math.min(Math.round((occupiedAreaSqFt / loc.areaSqFt) * 100), 100) : 0,
      itemCount: occ ? occ.itemCount : 0,
    };
  });

  const totals = result.reduce(
    (acc, l) => ({
      totalAreaSqFt: acc.totalAreaSqFt + l.areaSqFt,
      occupiedAreaSqFt: acc.occupiedAreaSqFt + l.occupiedAreaSqFt,
    }),
    { totalAreaSqFt: 0, occupiedAreaSqFt: 0 }
  );
  totals.availableAreaSqFt = totals.totalAreaSqFt - totals.occupiedAreaSqFt;
  totals.occupancyPercent = totals.totalAreaSqFt ? Math.round((totals.occupiedAreaSqFt / totals.totalAreaSqFt) * 100) : 0;

  res.json({ success: true, data: { locations: result, totals } });
});

// Rental report: accumulated rental per item (optionally filtered by
// customer/owner), as of "asOf" (defaults to today).
const getRentalReport = asyncHandler(async (req, res) => {
  const settings = await Settings.getSettings();
  const asOf = req.query.asOf ? new Date(req.query.asOf) : new Date();

  const filter = { isArchived: false };
  if (req.query.owner) filter.owner = req.query.owner;
  if (req.query.item) filter._id = req.query.item;

  const items = await Item.find(filter).populate('owner', 'customerId name businessName').populate('locationHistory.location', 'code zone');

  const rows = items
    .filter((i) => (i.locationHistory || []).length > 0)
    .map((item) => {
      const rental = calculateItemRental(item, settings, asOf);
      return {
        itemId: item.itemId,
        itemName: item.name,
        owner: item.owner ? item.owner.businessName || item.owner.name : '',
        ownerId: item.owner ? item.owner.customerId : '',
        accumulatedRental: rental.amount,
        detail: rental.details,
      };
    });

  const totalRental = rows.reduce((s, r) => s + r.accumulatedRental, 0);
  res.json({ success: true, data: { asOf, rows, totalRental: Math.round(totalRental * 100) / 100 } });
});

module.exports = {
  listLocations,
  createLocation,
  updateLocation,
  archiveLocation,
  restoreLocation,
  deleteLocation,
  getOccupancyMap,
  getRentalReport,
};
