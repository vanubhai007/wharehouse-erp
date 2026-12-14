const express = require('express');
const ctrl = require('../controllers/paymentController');
const validate = require('../middleware/validate');
const { paymentValidator } = require('../validators/paymentValidators');
const { protect, authorize } = require('../middleware/auth');
const { upload, folder, requireCloudinary } = require('../middleware/upload');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

const canManage = authorize(ROLES.ADMIN, ROLES.ACCOUNTS);
// Voiding a payment is the single highest financial-risk action in this
// system (Phase 12a) - deliberately Admin-only, narrower than canManage.
const canVoid = authorize(ROLES.ADMIN);

router.get('/', ctrl.listPayments);
router.post('/', canManage, paymentValidator, validate, ctrl.createPayment);
router.post('/:id/void', canVoid, ctrl.voidPayment);
router.get('/:id/receipt', ctrl.downloadReceipt);
router.post(
  '/:id/proof',
  canManage,
  requireCloudinary,
  (req, res, next) => folder('payments')(req, res, next),
  upload.array('files', 5),
  ctrl.addProof
);

module.exports = router;
