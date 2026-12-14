const express = require('express');
const ctrl = require('../controllers/agentCommissionRecoveryController');
const { protect, authorize } = require('../middleware/auth');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

const canManage = authorize(ROLES.ADMIN, ROLES.ACCOUNTS);
const canTerminate = authorize(ROLES.ADMIN);

// Registered before '/:id' so 'mine' is never matched as a recovery id -
// same precaution already used in buyerRoutes.js for 'enquiries'.
router.get('/mine', authorize(ROLES.SALES_AGENT), ctrl.listMine);

router.get('/', canManage, ctrl.listRecoveries);
router.post('/', canManage, ctrl.createRecoveryCase);
router.get('/:id', canManage, ctrl.getRecovery);
router.post('/:id/receipt', canManage, ctrl.addReceipt);
router.post('/:id/cancel', canTerminate, ctrl.cancelRecovery);
router.post('/:id/write-off', canTerminate, ctrl.writeOffRecovery);

module.exports = router;
