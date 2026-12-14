const express = require('express');
const ctrl = require('../controllers/warehouseController');
const validate = require('../middleware/validate');
const { locationValidator } = require('../validators/warehouseValidators');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');

const router = express.Router();
router.use(protect);

router.get('/locations', authorizeModule('warehouseLocations', 'view'), ctrl.listLocations);
router.post('/locations', authorizeModule('warehouseLocations', 'create'), locationValidator, validate, ctrl.createLocation);
router.put('/locations/:id', authorizeModule('warehouseLocations', 'edit'), ctrl.updateLocation);
// D-1A Archive/Restore business logic is unchanged - only the
// authorization source moves to this dynamic lookup.
router.post('/locations/:id/archive', authorizeModule('warehouseLocations', 'singleDelete'), ctrl.archiveLocation);
router.post('/locations/:id/restore', authorizeModule('warehouseLocations', 'restore'), ctrl.restoreLocation);
// Final Change Phase, Change 4: same singleDelete permission slot as
// archive above - the owner's decision reuses the existing permission
// mechanism rather than inventing a new one.
router.delete('/locations/:id', authorizeModule('warehouseLocations', 'singleDelete'), ctrl.deleteLocation);
router.get('/occupancy-map', authorizeModule('warehouseLocations', 'view'), ctrl.getOccupancyMap);
router.get('/rental-report', authorizeModule('warehouseLocations', 'view'), ctrl.getRentalReport);

module.exports = router;
