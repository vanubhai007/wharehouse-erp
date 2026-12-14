const express = require('express');
const ctrl = require('../controllers/reportController');
const multiOwnerCtrl = require('../controllers/multiOwnerReportController');
const { protect, authorize } = require('../middleware/auth');
const { REPORT_ACCESS } = require('../config/constants');
const { limitReportPdfExport: pdfLimits, limitPdfExport } = require('../middleware/rateLimit');

// Phase 7: the new reports below also support format=excel, which the
// shared limitReportPdfExport (format=pdf only) does not cover - this
// reuses the exact same underlying concurrency/rate-limit primitive
// (limitPdfExport) for both export formats, without touching
// rateLimit.js itself at all.
const exportLimits = (handler) => limitPdfExport(handler, { when: (req) => req.query.format === 'pdf' || req.query.format === 'excel' });

const router = express.Router();
router.use(protect);

const canViewOperational = authorize(...REPORT_ACCESS.operational);
const canViewCosts = authorize(...REPORT_ACCESS.costs);
const canViewSales = authorize(...REPORT_ACCESS.sales);
const canViewFinance = authorize(...REPORT_ACCESS.finance);
const canViewAudit = authorize(...REPORT_ACCESS.audit);

router.get('/inventory', canViewOperational, pdfLimits(ctrl.currentInventory));
router.get('/inventory/owner-wise', canViewOperational, ctrl.ownerWiseInventory);
router.get('/cost-sheet', canViewCosts, pdfLimits(ctrl.costSheetReport));
router.get('/expenses', canViewCosts, pdfLimits(ctrl.expenseReport));
router.get('/refurbishment', canViewOperational, pdfLimits(ctrl.refurbishmentReport));
router.get('/sales', canViewSales, pdfLimits(ctrl.salesReport));
router.get('/pending-approvals', canViewOperational, pdfLimits(ctrl.pendingApprovalsReport));
router.get('/outstanding-payments', canViewFinance, pdfLimits(ctrl.paymentOutstandingReport));
router.get('/settlements', canViewFinance, pdfLimits(ctrl.settlementReport));
router.get('/dispatch', canViewOperational, pdfLimits(ctrl.dispatchReport));
router.get('/audit', canViewAudit, pdfLimits(ctrl.auditReport));

// Phase 7 (Multi-Owner Reports & Dashboard): same REPORT_ACCESS role
// groups as every report above - no new permission scheme invented.
router.get('/master-sales', canViewSales, exportLimits(multiOwnerCtrl.masterSalesReport));
router.get('/owner-wise-sales', canViewSales, exportLimits(multiOwnerCtrl.ownerWiseSalesReport));
router.get('/buyer-payments', canViewFinance, exportLimits(multiOwnerCtrl.buyerPaymentReport));
router.get('/payment-allocations', canViewFinance, exportLimits(multiOwnerCtrl.paymentAllocationReport));
router.get('/owner-commission', canViewFinance, exportLimits(multiOwnerCtrl.ownerCommissionReport));
router.get('/owner-settlement', canViewFinance, exportLimits(multiOwnerCtrl.ownerSettlementReport));
router.get('/combined-dispatch', canViewOperational, exportLimits(multiOwnerCtrl.combinedDispatchReport));
router.get('/hr-mart-income', canViewFinance, exportLimits(multiOwnerCtrl.hrMartIncomeReport));

module.exports = router;
