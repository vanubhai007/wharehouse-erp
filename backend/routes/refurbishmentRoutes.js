const express = require('express');
const ctrl = require('../controllers/refurbishmentController');
const validate = require('../middleware/validate');
const { refurbishmentValidator } = require('../validators/refurbishmentValidators');
const { protect, authorize } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');
const { upload, folder, requireCloudinary } = require('../middleware/upload');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

// approve is gated narrower (Admin + Warehouse Manager only) than
// create/update/start/complete (which also include Warehouse Staff) -
// folding it into the migrated 'edit' permission would silently grant
// Warehouse Staff an approval power they don't have today, so it stays
// hardcoded exactly as before, outside the matrix.
const canApprove = authorize(ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER);

router.get('/', authorizeModule('refurbishment', 'view'), ctrl.listJobs);
router.post('/', authorizeModule('refurbishment', 'create'), refurbishmentValidator, validate, ctrl.createJob);
router.put('/:id', authorizeModule('refurbishment', 'edit'), ctrl.updateJob);
router.post('/:id/start', authorizeModule('refurbishment', 'edit'), ctrl.startJob);
router.post('/:id/complete', authorizeModule('refurbishment', 'edit'), ctrl.completeJob);
router.post('/:id/approve', canApprove, ctrl.approveJob);
router.post(
  '/:id/photos',
  authorizeModule('refurbishment', 'edit'),
  requireCloudinary,
  (req, res, next) => folder('refurbishment')(req, res, next),
  upload.array('files', 10),
  ctrl.addPhotos
);

module.exports = router;
