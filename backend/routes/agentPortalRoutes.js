const express = require('express');
const ctrl = require('../controllers/agentPortalController');
const { protect, authorize } = require('../middleware/auth');
const { ROLES } = require('../config/constants');
const validate = require('../middleware/validate');
const { followUpOutcomeValidator } = require('../validators/salesInquiryValidators');

const router = express.Router();
// Sales Agent only - Admin/Staff use /api/sales-agents and
// /api/agent-commissions instead, which already cover the equivalent
// oversight views for those roles.
router.use(protect, authorize(ROLES.SALES_AGENT));

router.get('/dashboard', ctrl.getDashboard);
router.get('/commissions', ctrl.listMyCommissions);

// Phase C-2, Stage 1 - registered before '/:id'-shaped routes so a literal
// segment like 'owners' is never swallowed by a param route (none exist on
// this router today, but kept in the same defensive order as every other
// router in this codebase that mixes list/detail routes).
router.get('/owners', ctrl.listMyOwners);
router.get('/owners/:ownerId', ctrl.getMyOwner);
router.get('/buyers', ctrl.listMyBuyers);
router.get('/buyers/:buyerId', ctrl.getMyBuyer);
router.get('/sales', ctrl.listMySales);
router.get('/invoices', ctrl.listMyInvoices);
router.get('/invoices/:id', ctrl.getMyInvoice);
router.get('/invoices/:id/pdf', ctrl.getMyInvoicePdf);
router.get('/performance', ctrl.getMyPerformance);

router.get('/leads', ctrl.listMyLeads);
router.post('/leads/:id/follow-up-outcome', followUpOutcomeValidator, validate, ctrl.recordMyLeadFollowUpOutcome);

module.exports = router;
