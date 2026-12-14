const express = require('express');
const ctrl = require('../controllers/paymentAllocationController');
const { protect, authorize } = require('../middleware/auth');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

// Same hardcoded Admin+Accounts gate as paymentRoutes.js's own canManage -
// Payment Allocation is a financial/recovery-adjacent route (Decision B,
// the same category Payment/Settlement/the recovery ledgers already use),
// not one of the dynamic authorizeModule-governed modules.
const canManage = authorize(ROLES.ADMIN, ROLES.ACCOUNTS);

router.get('/', canManage, ctrl.listAllocations);
router.post('/', canManage, ctrl.createAllocation);
router.get('/invoice/:invoiceId/summary', canManage, ctrl.getInvoiceSummary);

module.exports = router;
