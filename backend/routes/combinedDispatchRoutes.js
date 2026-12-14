const express = require('express');
const ctrl = require('../controllers/combinedDispatchController');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');

const router = express.Router();
router.use(protect);

// Same 'dispatch' module/action gates as the existing ordinary Dispatch
// routes (dispatchRoutes.js) - no new permission scheme invented.
router.get('/', authorizeModule('dispatch', 'view'), ctrl.listCombinedDispatches);
router.post('/', authorizeModule('dispatch', 'create'), ctrl.createCombinedDispatch);
router.get('/:id', authorizeModule('dispatch', 'view'), ctrl.getCombinedDispatch);
router.put('/:id', authorizeModule('dispatch', 'edit'), ctrl.updateCombinedDispatch);
router.post('/:id/schedule', authorizeModule('dispatch', 'edit'), ctrl.scheduleCombinedDispatch);
router.post('/:id/dispatch', authorizeModule('dispatch', 'edit'), ctrl.markCombinedDispatched);
router.post('/:id/confirm-delivery', authorizeModule('dispatch', 'edit'), ctrl.confirmCombinedDelivery);
router.post('/:id/close', authorizeModule('dispatch', 'edit'), ctrl.closeCombinedDispatch);

module.exports = router;
