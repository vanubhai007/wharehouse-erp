const express = require('express');
const ctrl = require('../controllers/ownerSettlementRecoveryController');
const { protect, authorize } = require('../middleware/auth');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

const canManage = authorize(ROLES.ADMIN, ROLES.ACCOUNTS);
const canTerminate = authorize(ROLES.ADMIN);

// No Owner/Customer self-service endpoint exists here, by design - no
// Owner/Customer login or portal is approved for this system.
router.get('/', canManage, ctrl.listRecoveries);
router.post('/', canManage, ctrl.createRecoveryCase);
router.get('/:id', canManage, ctrl.getRecovery);
router.post('/:id/receipt', canManage, ctrl.addReceipt);
router.post('/:id/cancel', canTerminate, ctrl.cancelRecovery);
router.post('/:id/write-off', canTerminate, ctrl.writeOffRecovery);

module.exports = router;
