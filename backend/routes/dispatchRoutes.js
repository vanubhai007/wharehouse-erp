const express = require('express');
const ctrl = require('../controllers/dispatchController');
const validate = require('../middleware/validate');
const { dispatchValidator } = require('../validators/dispatchValidators');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');
const { upload, folder, requireCloudinary } = require('../middleware/upload');

const router = express.Router();
router.use(protect);

// schedule/dispatch/confirm/close/proof were already gated identically to
// create/update before D-2, so folding them under 'edit' changes no role's
// access. pdf download has no role gate today and is left as-is.
router.get('/', authorizeModule('dispatch', 'view'), ctrl.listDispatches);
router.post('/', authorizeModule('dispatch', 'create'), dispatchValidator, validate, ctrl.createDispatch);
router.get('/:id', authorizeModule('dispatch', 'view'), ctrl.getDispatch);
router.put('/:id', authorizeModule('dispatch', 'edit'), ctrl.updateDispatch);
router.post('/:id/schedule', authorizeModule('dispatch', 'edit'), ctrl.scheduleDispatch);
router.post('/:id/dispatch', authorizeModule('dispatch', 'edit'), ctrl.markDispatched);
router.post('/:id/confirm-delivery', authorizeModule('dispatch', 'edit'), ctrl.confirmDelivery);
router.post('/:id/close', authorizeModule('dispatch', 'edit'), ctrl.closeDispatch);
router.get('/:id/pdf', ctrl.downloadDispatchNote);
router.post(
  '/:id/proof',
  authorizeModule('dispatch', 'edit'),
  requireCloudinary,
  (req, res, next) => folder('dispatch')(req, res, next),
  upload.array('files', 5),
  ctrl.addDeliveryProof
);
router.delete('/:id/proof/:fileId', authorizeModule('dispatch', 'edit'), ctrl.removeDeliveryProof);

module.exports = router;
