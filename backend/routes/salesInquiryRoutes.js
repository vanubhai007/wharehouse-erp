const express = require('express');
const ctrl = require('../controllers/salesInquiryController');
const validate = require('../middleware/validate');
const { salesInquiryValidator, statusUpdateValidator, followUpOutcomeValidator } = require('../validators/salesInquiryValidators');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');

const router = express.Router();
router.use(protect);

router.get('/', authorizeModule('salesInquiries', 'view'), ctrl.listInquiries);
router.post('/', authorizeModule('salesInquiries', 'create'), salesInquiryValidator, validate, ctrl.createInquiry);
router.get('/:id', authorizeModule('salesInquiries', 'view'), ctrl.getInquiry);
router.put('/:id', authorizeModule('salesInquiries', 'edit'), salesInquiryValidator, validate, ctrl.updateInquiry);
router.post('/:id/status', authorizeModule('salesInquiries', 'edit'), statusUpdateValidator, validate, ctrl.updateStatus);
router.post('/:id/follow-up-outcome', authorizeModule('salesInquiries', 'edit'), followUpOutcomeValidator, validate, ctrl.recordFollowUpOutcome);
router.get('/:id/alerts', authorizeModule('salesInquiries', 'view'), ctrl.listAlerts);
router.post('/:id/alerts/:alertId/retry-whatsapp', authorizeModule('salesInquiries', 'edit'), ctrl.retryWhatsAppAlert);
router.post('/:id/convert-to-buyer', authorizeModule('salesInquiries', 'edit'), ctrl.convertToBuyer);
// Global Delete Management System, Phase 1.
router.delete('/:id', authorizeModule('salesInquiries', 'singleDelete'), ctrl.deleteInquiry);

module.exports = router;
