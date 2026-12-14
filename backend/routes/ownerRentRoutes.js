const express = require('express');
const ctrl = require('../controllers/ownerRentController');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');

const router = express.Router();
router.use(protect);

router.get('/pending', authorizeModule('ownerRent', 'view'), ctrl.listPendingSpaceUpdates);

router.get('/:ownerId/space', authorizeModule('ownerRent', 'view'), ctrl.listSpaceHistory);
router.post('/:ownerId/space', authorizeModule('ownerRent', 'create'), ctrl.createSpaceRecord);

router.get('/:ownerId/ledger', authorizeModule('ownerRent', 'view'), ctrl.getLedgerSummary);

router.get('/:ownerId/payments', authorizeModule('ownerRent', 'view'), ctrl.listRentPayments);
router.post('/:ownerId/payments', authorizeModule('ownerRent', 'create'), ctrl.createRentPayment);
router.post('/:ownerId/payments/:paymentId/void', authorizeModule('ownerRent', 'singleDelete'), ctrl.voidRentPayment);

module.exports = router;
