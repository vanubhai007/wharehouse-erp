const Item = require('../models/Item');
const Customer = require('../models/Customer');
const Expense = require('../models/Expense');
const Approval = require('../models/Approval');
const SaleProposal = require('../models/SaleProposal');
const WarehouseLocation = require('../models/WarehouseLocation');
const AuditLog = require('../models/AuditLog');
const Refurbishment = require('../models/Refurbishment');
const Settings = require('../models/Settings');
const SalesInquiry = require('../models/SalesInquiry');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Settlement = require('../models/Settlement');
const CombinedDispatch = require('../models/CombinedDispatch');
const asyncHandler = require('../utils/asyncHandler');
const { calculateItemRental } = require('../services/rentalService');
const { REPORT_ACCESS } = require('../config/constants');

// A multi-item Owner-consolidated proposal (Phase 1/2) has no top-level
// proposedPrice/discountAmount at all - reading them directly (as the
// pre-Phase-7 code below always did) produces NaN, not 0, for every such
// proposal. Fixed here, not assumed: confirmed by reading
// models/SaleProposal.js - those fields are genuinely absent, not zero,
// for that shape. The legacy branch is left as the EXACT pre-existing
// formula (proposedPrice - discountAmount, deliberately NOT multiplied
// by quantity, matching this dashboard's own prior behavior precisely) -
// only the previously-NaN multi-item case is fixed, nothing about
// existing single-item figures changes.
function proposalSaleValue(p) {
  if (Array.isArray(p.items) && p.items.length > 0) {
    return p.items.reduce((s, e) => s + (e.proposedPrice * (e.quantity || 1) - (e.discountAmount || 0)), 0);
  }
  return p.proposedPrice - p.discountAmount;
}

// Every figure here is computed live from MongoDB - nothing is hardcoded.
// Cards map 1:1 to a filtered list page on the frontend via the "link" field.
const getDashboard = asyncHandler(async (req, res) => {
  const [
    totalInventory,
    totalCustomers,
    received,
    inWarehouse,
    underRefurbishment,
    availableForSale,
    pendingApprovals,
    convertedProposals,
    occupancyAgg,
    totalLocationsAgg,
    expensesByCategory,
    recentAudit,
    pendingRefurbJobs,
    activeItems,
    waitingForStockCount,
    newlyAvailableCount,
    callPendingCount,
    convertedToSaleCount,
    stockAvailabilityLeads,
    multiOwnerSalesAgg,
    buyerOutstandingAgg,
    buyerPaymentsReceivedAgg,
    settlementTotalsAgg,
    combinedDispatchByStatus,
  ] = await Promise.all([
    Item.countDocuments({ isArchived: false }),
    Customer.countDocuments({ isActive: true }),
    Item.countDocuments({ status: 'Received' }),
    Item.countDocuments({ status: 'In Warehouse' }),
    Item.countDocuments({ status: 'Under Refurbishment' }),
    Item.countDocuments({ status: 'Available for Sale' }),
    Approval.countDocuments({ decision: 'Pending' }),
    SaleProposal.find({ status: 'Converted' }),
    Item.aggregate([
      { $match: { isArchived: false, currentLocation: { $ne: null } } },
      { $group: { _id: null, occupiedAreaSqFt: { $sum: '$storageAreaSqFt' } } },
    ]),
    WarehouseLocation.aggregate([{ $match: { isActive: true } }, { $group: { _id: null, totalAreaSqFt: { $sum: '$areaSqFt' } } }]),
    // Change 6 follow-up: a Refurbishment-category Expense is supposed to
    // be permanently deleted along with its Item (itemController.deleteItem),
    // never left snapshotted - but an Expense that was itemSnapshot-ted
    // under the earlier, broader rule (before Change 6 narrowed to exclude
    // Refurbishment) can still exist as leftover data, since nothing
    // retroactively migrates it. Such a document is identifiable exactly
    // by having BOTH category 'Refurbishment' AND itemSnapshot set (which
    // deleteItem only ever writes once its item is gone) - excluded here
    // so a deleted item's Refurbishment cost never resurfaces on the
    // Dashboard. Every other category keeps counting its itemSnapshot-ted
    // history exactly as Change 5 intends.
    Expense.aggregate([
      { $match: { $or: [{ category: { $ne: 'Refurbishment' } }, { itemSnapshot: { $exists: false } }] } },
      { $group: { _id: '$category', total: { $sum: '$amount' } } },
    ]),
    AuditLog.find().sort({ createdAt: -1 }).limit(15),
    Refurbishment.countDocuments({ status: { $in: ['Assigned', 'In Progress'] } }),
    Item.find({ isArchived: false }),
    // Lead-to-Stock Availability Alert feature. These 4 buckets are
    // deliberately non-overlapping: waitingForStock = no confirmed match
    // yet (including ambiguous/manual-review matches, which stay in this
    // status by design - see stockMatchService); newlyAvailable = a
    // confirmed match was found and no one has acted on it yet; callPending
    // = the explicit "someone still needs to call" subset of that same
    // bucket; convertedToSale = tracked by followUpOutcome, independent of
    // the inquiry's current status.
    SalesInquiry.countDocuments({ status: 'Waiting for Stock' }),
    SalesInquiry.countDocuments({ status: 'Newly Available' }),
    SalesInquiry.countDocuments({ status: 'Newly Available', followUpOutcome: { $exists: false } }),
    SalesInquiry.countDocuments({ followUpOutcome: 'Converted to Sale' }),
    SalesInquiry.find({ status: { $in: ['Waiting for Stock', 'Newly Available'] } })
      .populate('matchedItem', 'itemId name sku')
      .populate('salesAgent', 'name')
      .sort({ createdAt: -1 })
      .limit(10),
    // Phase 7 (Multi-Owner Reports & Dashboard). "Multi-Owner" = an
    // Active Invoice whose own saleProposals array has more than one
    // distinct proposal (Phase 2) - computed in the aggregation itself,
    // never by fetching every invoice into memory, so this scales the
    // same way the rest of this dashboard's count-only queries already do.
    Invoice.aggregate([
      { $match: { type: 'Invoice', status: 'Active' } },
      { $project: { grandTotal: 1, amountPaid: 1, ownerCount: { $size: { $ifNull: ['$saleProposals', []] } } } },
      { $match: { ownerCount: { $gt: 1 } } },
      { $group: { _id: null, count: { $sum: 1 }, totalValue: { $sum: '$grandTotal' } } },
    ]),
    // Buyer Outstanding = sum(grandTotal - amountPaid) across every
    // Active invoice (Combined or legacy) - never the invoice's own
    // grandTotal alone, which would ignore what has already been paid.
    Invoice.aggregate([
      { $match: { type: 'Invoice', status: 'Active' } },
      { $group: { _id: null, totalOutstanding: { $sum: { $subtract: ['$grandTotal', '$amountPaid'] } } } },
    ]),
    // Buyer Payments Received - actual received money only (never
    // invoice value) - Active Payment rows, Receivable direction only.
    Payment.aggregate([
      { $match: { direction: 'Receivable', status: 'Active' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    // Owner Payable / Commission Generated / Owner Settlement Paid -
    // all three from the same Settlement collection, excluding Reversed
    // (which no longer represents a real payable or a real payout), in
    // one aggregation. "Owner Payable" here is the gross theoretical
    // total (ownerPayable) - "Pending Owner Settlement" below is the
    // net-of-amountSettled figure, a deliberately different, separate
    // KPI, never double-counted against this one.
    Settlement.aggregate([
      { $match: { status: { $ne: 'Reversed' } } },
      { $group: { _id: null, totalOwnerPayable: { $sum: '$ownerPayable' }, totalCommission: { $sum: '$commissionAmount' }, totalSettled: { $sum: '$amountSettled' } } },
    ]),
    CombinedDispatch.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);

  const totalSalesValue = convertedProposals.reduce((s, p) => s + proposalSaleValue(p), 0);

  const settings = await Settings.getSettings();
  const totalRental = activeItems.reduce((s, item) => s + calculateItemRental(item, settings).amount, 0);

  const expenseTotals = {};
  for (const e of expensesByCategory) expenseTotals[e._id] = e.total;

  const occupiedAreaSqFt = occupancyAgg[0]?.occupiedAreaSqFt || 0;
  const totalAreaSqFt = totalLocationsAgg[0]?.totalAreaSqFt || 0;
  const occupancyPercent = totalAreaSqFt ? Math.round((occupiedAreaSqFt / totalAreaSqFt) * 100) : 0;

  const totalPurchaseCost = activeItems.reduce((s, i) => s + (i.purchaseCost || 0), 0);
  const totalInventoryCost =
    totalPurchaseCost +
    totalRental +
    (expenseTotals['Refurbishment'] || 0) +
    (expenseTotals['Marketing'] || 0) +
    (expenseTotals['Inbound Logistics'] || 0) +
    (expenseTotals['Outbound Logistics'] || 0) +
    (expenseTotals['Other'] || 0);

  const statusCounts = {};
  for (const item of activeItems) statusCounts[item.status] = (statusCounts[item.status] || 0) + 1;

  // Phase 7 (Multi-Owner Reports & Dashboard) derived figures.
  const multiOwnerSalesCount = multiOwnerSalesAgg[0]?.count || 0;
  const multiOwnerSalesValue = Math.round((multiOwnerSalesAgg[0]?.totalValue || 0) * 100) / 100;
  const buyerOutstanding = Math.round((buyerOutstandingAgg[0]?.totalOutstanding || 0) * 100) / 100;
  const buyerPaymentsReceived = Math.round((buyerPaymentsReceivedAgg[0]?.total || 0) * 100) / 100;
  const ownerPayableTotal = Math.round((settlementTotalsAgg[0]?.totalOwnerPayable || 0) * 100) / 100;
  const commissionGenerated = Math.round((settlementTotalsAgg[0]?.totalCommission || 0) * 100) / 100;
  const ownerSettlementPaid = Math.round((settlementTotalsAgg[0]?.totalSettled || 0) * 100) / 100;
  const pendingOwnerSettlement = Math.round((ownerPayableTotal - ownerSettlementPaid) * 100) / 100;
  const dispatchStatusCounts = {};
  for (const d of combinedDispatchByStatus) dispatchStatusCounts[d._id] = d.count;

  const data = {
    cards: {
      totalInventory: { value: totalInventory, link: '/inventory' },
      totalCustomers: { value: totalCustomers, link: '/customers' },
      itemsReceived: { value: received, link: '/inventory?status=Received' },
      itemsInWarehouse: { value: inWarehouse, link: '/inventory?status=In Warehouse' },
      warehouseOccupancyPercent: { value: occupancyPercent, link: '/warehouse' },
      underRefurbishment: { value: underRefurbishment, link: '/inventory?status=Under Refurbishment' },
      availableForSale: { value: availableForSale, link: '/inventory?status=Available for Sale' },
      pendingApprovals: { value: pendingApprovals, link: '/approvals' },
      totalSales: { value: convertedProposals.length, link: '/sales?status=Converted' },
      totalSalesValue: { value: Math.round(totalSalesValue * 100) / 100, link: '/sales?status=Converted' },
      accumulatedRental: { value: Math.round(totalRental * 100) / 100, link: '/warehouse/rental-report' },
      // Final Change Phase, Change 1: these four previously linked to
      // '/reports/expenses' and '/reports/cost-sheet' directly - paths the
      // router never registers (only '/reports' itself is a route;
      // ReportsHub is a single tabbed page, and each tab's own `path` field
      // is used only for the PDF filename, never as a real route - see
      // ReportsHub.jsx's own `tab`/`category` query-param handling). Fixed
      // by linking to the one real route with the right tab/filter selected.
      refurbishmentExpense: { value: expenseTotals['Refurbishment'] || 0, link: '/reports?tab=expenses&category=Refurbishment' },
      marketingExpense: { value: expenseTotals['Marketing'] || 0, link: '/reports?tab=expenses&category=Marketing' },
      logisticsExpense: {
        value: (expenseTotals['Inbound Logistics'] || 0) + (expenseTotals['Outbound Logistics'] || 0),
        // Spans two categories (Inbound + Outbound Logistics) - no single
        // category filter represents both, so this lands on the
        // unfiltered expense report, same as before this fix.
        link: '/reports?tab=expenses',
      },
      totalInventoryCost: { value: Math.round(totalInventoryCost * 100) / 100, link: '/reports?tab=cost-sheet' },
      // Phase 7 (Multi-Owner Reports & Dashboard).
      multiOwnerSales: { value: multiOwnerSalesCount, link: '/reports?tab=master-sales' },
      multiOwnerSalesValue: { value: multiOwnerSalesValue, link: '/reports?tab=master-sales' },
      buyerPaymentsReceived: { value: buyerPaymentsReceived, link: '/reports?tab=buyer-payments' },
      buyerOutstanding: { value: buyerOutstanding, link: '/reports?tab=buyer-payments' },
      ownerPayable: { value: ownerPayableTotal, link: '/reports?tab=owner-settlement' },
      commissionGenerated: { value: commissionGenerated, link: '/reports?tab=owner-commission' },
      ownerSettlementPaid: { value: ownerSettlementPaid, link: '/reports?tab=owner-settlement' },
      pendingOwnerSettlement: { value: pendingOwnerSettlement, link: '/reports?tab=owner-settlement' },
    },
    charts: {
      itemsByStatus: Object.entries(statusCounts).map(([status, count]) => ({ status, count })),
      expensesByCategory: Object.entries(expenseTotals).map(([category, total]) => ({ category, total })),
      combinedDispatchByStatus: Object.entries(dispatchStatusCounts).map(([status, count]) => ({ status, count })),
    },
    recentActivity: recentAudit,
    pendingTasks: {
      pendingApprovals,
      pendingRefurbishmentJobs: pendingRefurbJobs,
    },
    stockAvailabilityLeads: {
      counts: {
        waitingForStock: waitingForStockCount,
        newlyAvailable: newlyAvailableCount,
        callPending: callPendingCount,
        convertedToSale: convertedToSaleCount,
      },
      leads: stockAvailabilityLeads,
    },
  };

  // Each figure is only shown to the roles allowed to view the report it
  // summarizes (see REPORT_ACCESS). Lists are emptied rather than removed so
  // the response shape stays stable.
  const role = req.user.role;
  if (!REPORT_ACCESS.sales.includes(role)) {
    delete data.cards.totalSalesValue;
    delete data.cards.multiOwnerSales;
    delete data.cards.multiOwnerSalesValue;
  }
  // Phase 7: the new Owner-financial cards follow the exact same
  // REPORT_ACCESS.finance role set the existing settlements/outstanding-
  // payments reports already use - no new access list invented.
  if (!REPORT_ACCESS.finance.includes(role)) {
    for (const key of ['buyerPaymentsReceived', 'buyerOutstanding', 'ownerPayable', 'commissionGenerated', 'ownerSettlementPaid', 'pendingOwnerSettlement']) {
      delete data.cards[key];
    }
  }
  if (!REPORT_ACCESS.operational.includes(role)) {
    data.charts.combinedDispatchByStatus = [];
  }
  if (!REPORT_ACCESS.costs.includes(role)) {
    for (const key of ['accumulatedRental', 'refurbishmentExpense', 'marketingExpense', 'logisticsExpense', 'totalInventoryCost']) {
      delete data.cards[key];
    }
    data.charts.expensesByCategory = [];
  }
  if (!REPORT_ACCESS.audit.includes(role)) {
    data.recentActivity = [];
  }
  // Same role list already used for the Sales report / totalSalesValue card
  // above - reused rather than introducing a new access list, consistent
  // with this controller's existing pattern.
  if (!REPORT_ACCESS.sales.includes(role)) {
    delete data.stockAvailabilityLeads;
  }
  data.access = {
    expenses: REPORT_ACCESS.costs.includes(role),
    recentActivity: REPORT_ACCESS.audit.includes(role),
    stockAvailabilityLeads: REPORT_ACCESS.sales.includes(role),
    ownerFinance: REPORT_ACCESS.finance.includes(role),
  };

  res.json({ success: true, data });
});

module.exports = { getDashboard };
