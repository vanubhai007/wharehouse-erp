const express = require('express');
const ctrl = require('../controllers/saleProposalController');
const validate = require('../middleware/validate');
const { saleProposalValidator } = require('../validators/saleProposalValidators');
const { protect } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');

const router = express.Router();
router.use(protect);

// draft/submit/cancel sub-actions were already gated identically to
// create/update before D-2, so folding them under 'create'/'edit' changes
// no role's access.
router.get('/', authorizeModule('saleProposals', 'view'), ctrl.listProposals);
router.post('/', authorizeModule('saleProposals', 'create'), saleProposalValidator, validate, ctrl.createProposal);
router.post('/draft', authorizeModule('saleProposals', 'create'), saleProposalValidator, validate, ctrl.createDraft);
router.get('/:id', authorizeModule('saleProposals', 'view'), ctrl.getProposal);
router.put('/:id', authorizeModule('saleProposals', 'edit'), ctrl.updateDraft);
router.post('/:id/submit', authorizeModule('saleProposals', 'edit'), ctrl.submitDraft);
router.post('/:id/submit-for-approval', authorizeModule('saleProposals', 'edit'), ctrl.submitForApproval);
router.post('/:id/cancel', authorizeModule('saleProposals', 'edit'), ctrl.cancelProposal);
// Global Delete Management System: Sale Proposal permanent delete.
router.delete('/:id', authorizeModule('saleProposals', 'singleDelete'), ctrl.deleteProposal);

module.exports = router;
