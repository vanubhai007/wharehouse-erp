// Owner Space Rent Management, Phase 1a: computes accrued Owner Rent from
// OwnerSpaceRecord history. Deliberately reuses rentalService's own
// calculateRentalForPeriod (the exact day-prorata math already used for
// per-Item rental cost) rather than reimplementing it - rentalService.js
// itself is never modified, satisfying "keep the existing item-level
// rentalService.js completely unchanged." This file's own math applies
// that same primitive to a different, owner-level history (OwnerSpaceRecord)
// instead of Item.locationHistory - a parallel, independent use, not a
// shared dependency between the two subsystems.
const { calculateRentalForPeriod } = require('./rentalService');

/**
 * Computes accrued Owner Rent across the half-open range [from, to) by
 * walking the owner's OwnerSpaceRecord history. Each record's own window is
 * [record.effectiveDate, nextRecord.effectiveDate) - or up to `to` for the
 * most recent record, which is still open-ended (no endDate is ever stored;
 * it is implied by the next record, exactly mirroring how Item.locationHistory
 * entries are [startDate, endDate) with endDate=null meaning "still ongoing").
 *
 * @param {Array<{_id, occupiedSpaceSqFt, ratePerSqFtPerMonth, effectiveDate}>} records
 *   Must be pre-sorted ASCENDING by effectiveDate.
 * @param {Date|string} from inclusive
 * @param {Date|string} to exclusive
 * @param {number} flatDaysPerMonth 0 = use actual days in month (same convention as rentalService)
 */
function calculateOwnerRentAccrual(records, from, to, flatDaysPerMonth = 0) {
  if (!records || records.length === 0) return { amount: 0, breakdown: [] };
  const rangeStart = new Date(from);
  const rangeEnd = new Date(to);
  if (rangeEnd <= rangeStart) return { amount: 0, breakdown: [] };

  let total = 0;
  const breakdown = [];

  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const nextRecord = records[i + 1];
    const windowStart = new Date(record.effectiveDate);
    const windowEnd = nextRecord ? new Date(nextRecord.effectiveDate) : rangeEnd;

    const segmentStart = windowStart > rangeStart ? windowStart : rangeStart;
    const segmentEnd = windowEnd < rangeEnd ? windowEnd : rangeEnd;
    if (segmentEnd <= segmentStart) continue;

    const result = calculateRentalForPeriod(
      record.occupiedSpaceSqFt,
      record.ratePerSqFtPerMonth,
      segmentStart,
      segmentEnd,
      flatDaysPerMonth,
      segmentEnd
    );
    total += result.amount;
    if (result.amount > 0) {
      breakdown.push({
        spaceRecordId: record._id,
        occupiedSpaceSqFt: record.occupiedSpaceSqFt,
        ratePerSqFtPerMonth: record.ratePerSqFtPerMonth,
        periodStart: segmentStart,
        periodEnd: segmentEnd,
        amount: result.amount,
        monthlyBreakdown: result.breakdown,
      });
    }
  }

  return { amount: Math.round(total * 100) / 100, breakdown };
}

module.exports = { calculateOwnerRentAccrual };
