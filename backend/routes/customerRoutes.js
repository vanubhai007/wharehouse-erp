const express = require('express');
const ctrl = require('../controllers/customerController');
const validate = require('../middleware/validate');
const { customerValidator } = require('../validators/customerValidators');
const { protect, authorize } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');
const { upload, folder, requireCloudinary } = require('../middleware/upload');
const { ROLES } = require('../config/constants');

const router = express.Router();

router.use(protect);

// Phase D-2: setActive (Active/Deactivate) is not one of the 6 configurable
// matrix actions and stays hardcoded exactly as before - it is a distinct,
// D-1A-protected concept, deliberately independent of Archive/Restore.
const canSetActive = authorize(ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.ACCOUNTS);

router.get('/', authorizeModule('customers', 'view'), ctrl.listCustomers);
router.post('/', authorizeModule('customers', 'create'), customerValidator, validate, ctrl.createCustomer);
router.get('/:id', authorizeModule('customers', 'view'), ctrl.getCustomer);
router.get('/:id/profile', authorizeModule('customers', 'view'), ctrl.getCustomerProfile);
router.put('/:id', authorizeModule('customers', 'edit'), customerValidator, validate, ctrl.updateCustomer);
router.post('/:id/active', canSetActive, ctrl.setActive);
// D-1A Archive/Restore business logic is unchanged - only the
// authorization source moves from the old hardcoded `canManage` constant
// to this dynamic lookup, seeded with the exact same role set.
router.post('/:id/archive', authorizeModule('customers', 'singleDelete'), ctrl.archiveCustomer);
router.post('/:id/restore', authorizeModule('customers', 'restore'), ctrl.restoreCustomer);
// Final Change Phase, Change 4: same singleDelete permission slot as
// archive above.
router.delete('/:id', authorizeModule('customers', 'singleDelete'), ctrl.deleteCustomer);
router.post(
  '/:id/documents',
  authorizeModule('customers', 'edit'),
  requireCloudinary,
  (req, res, next) => folder('customers')(req, res, next),
  upload.array('files', 10),
  ctrl.addDocuments
);
router.delete('/:id/documents/:fileId', authorizeModule('customers', 'edit'), ctrl.removeDocument);

module.exports = router;
