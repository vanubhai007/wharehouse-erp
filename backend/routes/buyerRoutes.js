const express = require('express');
const ctrl = require('../controllers/buyerController');
const validate = require('../middleware/validate');
const { buyerValidator } = require('../validators/buyerValidators');
const { buyerEnquiryValidator } = require('../validators/buyerEnquiryValidators');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');

const router = express.Router();
router.use(protect);

router.get('/', authorizeModule('buyers', 'view'), ctrl.listBuyers);
router.post('/', authorizeModule('buyers', 'create'), buyerValidator, validate, ctrl.createBuyer);

// Registered before '/:id' so "enquiries" is never matched as a buyer id.
// Phase D-2: Buyer Enquiries is a deliberately separate permission module
// from Buyers (Decision D) - same current role set today, but independent
// going forward.
router.get('/enquiries', authorizeModule('buyerEnquiries', 'view'), ctrl.listEnquiries);
router.post('/enquiries', authorizeModule('buyerEnquiries', 'create'), buyerEnquiryValidator, validate, ctrl.createEnquiry);
router.get('/enquiries/:id', authorizeModule('buyerEnquiries', 'view'), ctrl.getEnquiry);
router.put('/enquiries/:id', authorizeModule('buyerEnquiries', 'edit'), buyerEnquiryValidator, validate, ctrl.updateEnquiry);
router.post('/enquiries/:id/negotiate', authorizeModule('buyerEnquiries', 'edit'), ctrl.addNegotiation);
router.post('/enquiries/:id/status', authorizeModule('buyerEnquiries', 'edit'), ctrl.updateEnquiryStatus);
router.post('/enquiries/:id/convert-to-buyer', authorizeModule('buyerEnquiries', 'edit'), ctrl.convertToBuyer);
// Global Delete Management System, Phase 1.
router.delete('/enquiries/:id', authorizeModule('buyerEnquiries', 'singleDelete'), ctrl.deleteEnquiry);

router.get('/:id', authorizeModule('buyers', 'view'), ctrl.getBuyer);
router.put('/:id', authorizeModule('buyers', 'edit'), buyerValidator, validate, ctrl.updateBuyer);
// D-1A Archive/Restore business logic is unchanged - only the
// authorization source moves to this dynamic lookup.
router.post('/:id/archive', authorizeModule('buyers', 'singleDelete'), ctrl.archiveBuyer);
router.post('/:id/restore', authorizeModule('buyers', 'restore'), ctrl.restoreBuyer);
// Final Change Phase, Change 4: same singleDelete permission slot as
// archive above.
router.delete('/:id', authorizeModule('buyers', 'singleDelete'), ctrl.deleteBuyer);

module.exports = router;
