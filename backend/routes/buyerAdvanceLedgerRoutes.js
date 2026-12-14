const express = require('express');
const ctrl = require('../controllers/buyerAdvanceLedgerController');
const { protect, authorize } = require('../middleware/auth');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

const canManage = authorize(ROLES.ADMIN, ROLES.ACCOUNTS);

router.get('/:buyerId', canManage, ctrl.listForBuyer);
router.post('/:buyerId/refund', canManage, ctrl.refund);

module.exports = router;
