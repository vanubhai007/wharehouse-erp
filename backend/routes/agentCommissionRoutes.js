const express = require('express');
const ctrl = require('../controllers/agentCommissionController');
const { protect, authorize } = require('../middleware/auth');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

// Calculating/paying a commission is a financial-confirmation action (same
// class as Settlement), gated the same way: Admin/Accounts. This is
// separate from commissionPercent *configuration*, which is gated by the
// canManageCommissions permission on salesAgentRoutes instead.
const canManage = authorize(ROLES.ADMIN, ROLES.ACCOUNTS);

router.get('/', canManage, ctrl.listCommissions);
router.post('/', canManage, ctrl.createCommission);
router.post('/:id/pay', canManage, ctrl.markPaid);
router.post('/:id/reverse', canManage, ctrl.reverseCommission);

module.exports = router;
