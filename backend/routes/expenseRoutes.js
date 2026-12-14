const express = require('express');
const ctrl = require('../controllers/expenseController');
const validate = require('../middleware/validate');
const { expenseValidator } = require('../validators/expenseValidators');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');
const { upload, folder, requireCloudinary } = require('../middleware/upload');

const router = express.Router();
router.use(protect);

router.get('/', authorizeModule('expenses', 'view'), ctrl.listExpenses);
router.post('/', authorizeModule('expenses', 'create'), expenseValidator, validate, ctrl.createExpense);
router.put('/:id', authorizeModule('expenses', 'edit'), ctrl.updateExpense);
// D-1A Archive/Restore business logic is unchanged - only the
// authorization source moves to this dynamic lookup.
router.post('/:id/archive', authorizeModule('expenses', 'singleDelete'), ctrl.archiveExpense);
router.post('/:id/restore', authorizeModule('expenses', 'restore'), ctrl.restoreExpense);
router.post(
  '/:id/receipts',
  authorizeModule('expenses', 'edit'),
  requireCloudinary,
  (req, res, next) => folder('expenses')(req, res, next),
  upload.array('files', 5),
  ctrl.addReceipts
);

module.exports = router;
