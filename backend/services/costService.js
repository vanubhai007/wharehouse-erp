const Expense = require('../models/Expense');
const Settings = require('../models/Settings');
const { calculateItemRental } = require('./rentalService');
const { planFifoAllocation } = require('./stockAllocationService');

// Formula (section 10 of the spec):
//   Total Item Cost = Base/Purchase Cost + Accumulated Rental + Refurbishment
//                    + Marketing + Applicable Logistics + Other Expenses
//
// Accumulated rental is computed live from the item's locationHistory
// (services/rentalService.js) rather than requiring a manual expense entry
// for every month. Any manually-entered "Warehouse Rental" expense (e.g. an
// adjustment or externally-invoiced charge) is added on top so it is never
// silently dropped, but is never auto-generated twice for the same period.
// All other categories are summed straight from Expense documents so each
// component stays visible and auditable - nothing is combined into an
// unexplained lump sum.
async function getItemCostSheet(item) {
  const settings = await Settings.getSettings();
  const expenses = await Expense.find({ item: item._id });

  const sum = (category) => expenses.filter((e) => e.category === category).reduce((s, e) => s + e.amount, 0);

  const liveRental = calculateItemRental(item, settings);
  const manualRentalAdjustment = sum('Warehouse Rental');

  // Phase INV-B: Actual Batch-wise Cost, never a weighted average, and
  // never recomputed/overwritten on the batch records themselves - this
  // only READS item.purchaseBatches. When batches exist, baseCost is the
  // oldest (FIFO-order) batch that still has remainingQuantity > 0 - i.e.
  // the real, actual cost of the next unit this item would supply, not a
  // blended figure. No batch ever has its remainingQuantity decremented
  // yet (FIFO consumption is explicitly out of scope for this phase), so
  // today every batch always qualifies; this is written to already do
  // the right thing once a future phase starts decrementing it. A legacy
  // item with no purchaseBatches at all keeps using its own flat
  // purchaseCost exactly as before - zero behavior change for any item
  // that predates this phase.
  let baseCost = item.purchaseCost || 0;
  let batchBreakdown;
  if (item.purchaseBatches && item.purchaseBatches.length > 0) {
    const sorted = [...item.purchaseBatches].sort((a, b) => {
      const aDate = a.purchaseDate || a.createdAt || 0;
      const bDate = b.purchaseDate || b.createdAt || 0;
      return new Date(aDate) - new Date(bDate);
    });
    const nextBatch = sorted.find((b) => b.remainingQuantity > 0) || sorted[sorted.length - 1];
    baseCost = nextBatch.unitCost;
    batchBreakdown = item.purchaseBatches.map((b) => ({
      batchId: b.batchId,
      quantity: b.quantity,
      remainingQuantity: b.remainingQuantity,
      unitCost: b.unitCost,
      purchaseDate: b.purchaseDate,
      purchaseSource: b.purchaseSource,
    }));
  }

  const breakdown = {
    baseCost,
    rental: Math.round((liveRental.amount + manualRentalAdjustment) * 100) / 100,
    refurbishment: sum('Refurbishment'),
    marketing: sum('Marketing'),
    logistics: sum('Inbound Logistics') + sum('Outbound Logistics'),
    commission: sum('Commission'),
    other: sum('Other'),
  };

  const totalCost =
    breakdown.baseCost +
    breakdown.rental +
    breakdown.refurbishment +
    breakdown.marketing +
    breakdown.logistics +
    breakdown.commission +
    breakdown.other;

  return {
    ...breakdown,
    totalCost: Math.round(totalCost * 100) / 100,
    rentalDetail: liveRental.details,
    expenses,
    ...(batchBreakdown ? { batchBreakdown } : {}),
  };
}

// Phase INV-C: quantity-aware cost preview for a SaleProposal covering
// `quantity` units. baseCost/totalCost become the ACTUAL, FIFO-ordered
// batch-wise cost of exactly those `quantity` units (never a weighted
// average, never a per-unit figure simply multiplied) - the other
// components (rental, refurbishment, marketing, logistics, commission,
// other) are read from getItemCostSheet exactly as already computed for
// the item as a whole and are deliberately NOT prorated by quantity - no
// business rule for splitting a whole-item expense across a partial sale
// was approved in this phase (see the INV-C final report's "known
// limitations"). For a 'Serialized' item, or a legacy 'Batch' item with no
// purchaseBatches at all, quantity is always 1 (enforced by the caller),
// so this is numerically identical to getItemCostSheet's own result.
async function previewProposalCost(item, quantity) {
  const sheet = await getItemCostSheet(item);
  const otherComponents = sheet.rental + sheet.refurbishment + sheet.marketing + sheet.logistics + sheet.commission + sheet.other;

  if (item.trackingType !== 'Batch' || !item.purchaseBatches || item.purchaseBatches.length === 0) {
    const baseCost = Math.round(sheet.baseCost * quantity * 100) / 100;
    return { ...sheet, baseCost, totalCost: Math.round((baseCost + otherComponents) * 100) / 100, sufficientStock: true, shortBy: 0 };
  }

  const plan = planFifoAllocation(item, quantity);
  const baseCost = Math.round(plan.totalCost * 100) / 100;
  return {
    ...sheet,
    baseCost,
    totalCost: Math.round((baseCost + otherComponents) * 100) / 100,
    sufficientStock: plan.sufficientStock,
    shortBy: plan.shortBy,
    allocationPreview: plan.lines,
  };
}

module.exports = { getItemCostSheet, previewProposalCost };
