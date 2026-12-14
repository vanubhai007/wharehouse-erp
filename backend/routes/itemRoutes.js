const express = require('express');
const ctrl = require('../controllers/itemController');
const validate = require('../middleware/validate');
const { itemValidator, statusChangeValidator } = require('../validators/itemValidators');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');
const { upload, folder, requireCloudinary } = require('../middleware/upload');
const { limitPdfExport } = require('../middleware/rateLimit');

const router = express.Router();
router.use(protect);

// changeStatus/moveLocation/media add-remove were already gated identically
// to create/update before D-2, so folding them under 'edit' changes no
// role's access.
router.get('/', authorizeModule('items', 'view'), ctrl.listItems);
// Phase INV-E: exportPdf previously had no role gate at all (only the rate
// limiter below) - any authenticated non-Sales-Agent role could export the
// full Items PDF regardless of their items.view permission. Closed by
// requiring the same 'view' permission as every other read endpoint on this
// module; the rate limiter, PDF generation, filters and response format are
// all unchanged.
router.get('/export/pdf', authorizeModule('items', 'view'), limitPdfExport(ctrl.exportPdf));
// Professional Inventory Status Filtering: per-status counts for the
// Inventory List's status tabs - same 'view' gate as every other read route
// on this module.
router.get('/status-counts', authorizeModule('items', 'view'), ctrl.getStatusCounts);
router.post('/', authorizeModule('items', 'create'), itemValidator, validate, ctrl.createItem);
router.get('/:id', authorizeModule('items', 'view'), ctrl.getItem);
router.put('/:id', authorizeModule('items', 'edit'), ctrl.updateItem);
// D-1A Archive/Restore business logic is unchanged - only the
// authorization source moves to this dynamic lookup.
router.post('/:id/archive', authorizeModule('items', 'singleDelete'), ctrl.archiveItem);
router.post('/:id/restore', authorizeModule('items', 'restore'), ctrl.restoreItem);
// Final Change Phase, Change 4: same singleDelete permission slot as
// archive above.
router.delete('/:id', authorizeModule('items', 'singleDelete'), ctrl.deleteItem);
router.post('/:id/status', authorizeModule('items', 'edit'), statusChangeValidator, validate, ctrl.changeStatus);
router.post('/:id/move-location', authorizeModule('items', 'edit'), ctrl.moveLocation);
router.get('/:id/cost-sheet', authorizeModule('items', 'view'), ctrl.getCostSheet);
router.get('/:id/history', authorizeModule('items', 'view'), ctrl.getHistory);
router.post(
  '/:id/media',
  authorizeModule('items', 'edit'),
  requireCloudinary,
  (req, res, next) => folder('items')(req, res, next),
  upload.array('files', 10),
  ctrl.addMedia
);
router.delete('/:id/media/:fileId', authorizeModule('items', 'edit'), ctrl.removeMedia);

module.exports = router;
