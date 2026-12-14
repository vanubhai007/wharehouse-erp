const express = require('express');
const ctrl = require('../controllers/invoiceController');
const validate = require('../middleware/validate');
const { invoiceFromProposalValidator, quotationValidator, directInvoiceValidator, combinedInvoiceValidator } = require('../validators/invoiceValidators');
const { protect, authorize } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

const canManage = authorize(ROLES.ADMIN, ROLES.ACCOUNTS, ROLES.SALES_MANAGER);
// Voiding a real Invoice is narrower than general invoice management
// (Phase 12a approved scope: Admin + Accounts only, not Sales/Buyer Manager).
const canVoid = authorize(ROLES.ADMIN, ROLES.ACCOUNTS);

router.get('/', ctrl.listInvoices);
router.post('/from-proposal', canManage, invoiceFromProposalValidator, validate, ctrl.createInvoiceFromProposal);
// Direct Sales phase: same canManage gate as the other two invoice-creation
// routes above - no new permission scheme invented.
router.post('/direct', canManage, directInvoiceValidator, validate, ctrl.createDirectInvoice);
// Phase 2 (Multi-Owner Combined Invoice): same canManage gate as every
// other invoice-creation route - no new permission scheme invented.
router.post('/combined', canManage, combinedInvoiceValidator, validate, ctrl.createCombinedInvoice);
router.post('/quotation', canManage, quotationValidator, validate, ctrl.createQuotation);
router.post('/:id/cancel', canManage, ctrl.cancelQuotation);
router.post('/:id/void', canVoid, ctrl.voidInvoice);
// Permanent Invoice Delete: governed by the Role & Permission module
// (authorizeModule), not the hardcoded role lists above - the seed data
// grants only Admin 'invoices'.singleDelete by default, and an Admin can
// grant it to any other role from Manage Permissions without a code change.
router.delete('/:id', authorizeModule('invoices', 'singleDelete'), ctrl.deleteInvoice);
router.get('/:id', ctrl.getInvoice);
router.get('/:id/pdf', ctrl.downloadPdf);

module.exports = router;
