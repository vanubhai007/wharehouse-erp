const { body } = require('express-validator');
const { isWholeRupee } = require('../utils/money');

const invoiceFromProposalValidator = [
  body('saleProposal').notEmpty().withMessage('Sale proposal is required'),
  body('dueDate').optional().isISO8601(),
];

const quotationValidator = [
  body('item').notEmpty().withMessage('Item is required'),
  body('buyer').notEmpty().withMessage('Buyer is required'),
  body('unitPrice').isFloat({ gt: 0 }).withMessage('Unit price must be greater than 0')
    .bail().custom(isWholeRupee).withMessage('Unit price must be a whole Rupee amount (no decimal places)'),
  body('discount').optional().isFloat({ min: 0 })
    .bail().custom(isWholeRupee).withMessage('Discount must be a whole Rupee amount (no decimal places)'),
];

// Direct Sales phase: field names match saleProposalValidator's own
// (proposedPrice/discountAmount/gstPercent/quantity), not quotationValidator's
// (unitPrice/discount) - createDirectInvoice reuses buildProposalFields
// directly, which expects exactly these names.
const directInvoiceValidator = [
  body('item').notEmpty().withMessage('Item is required'),
  body('buyer').notEmpty().withMessage('Buyer is required'),
  body('proposedPrice').isFloat({ gt: 0 }).withMessage('Unit selling price must be greater than 0')
    .bail().custom(isWholeRupee).withMessage('Unit selling price must be a whole Rupee amount (no decimal places)'),
  body('discountAmount').optional().isFloat({ min: 0 }).withMessage('Discount amount must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('Discount amount must be a whole Rupee amount (no decimal places)'),
  body('gstPercent').optional().isFloat({ min: 0 }).withMessage('GST % must be a non-negative number'),
  body('quantity').optional().isInt({ min: 1 }).withMessage('Quantity must be a whole number of at least 1'),
  body('dueDate').optional().isISO8601(),
  body('idempotencyKey').optional().isString().isLength({ max: 200 }),
];

// Phase 2 (Multi-Owner Combined Invoice): same field names as
// directInvoiceValidator per-line (proposedPrice/discountAmount/gstPercent/
// quantity), since createCombinedInvoice reuses buildProposalFields
// per-line exactly as createDirectInvoice does for its one item.
const combinedInvoiceValidator = [
  body('buyer').notEmpty().withMessage('Buyer is required'),
  body('items').isArray({ min: 1 }).withMessage('At least one item is required'),
  body('items.*.item').notEmpty().withMessage('Item is required for every line'),
  body('items.*.proposedPrice').isFloat({ gt: 0 }).withMessage('Unit selling price must be greater than 0')
    .bail().custom(isWholeRupee).withMessage('Unit selling price must be a whole Rupee amount (no decimal places)'),
  body('items.*.discountAmount').optional().isFloat({ min: 0 }).withMessage('Discount amount must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('Discount amount must be a whole Rupee amount (no decimal places)'),
  body('items.*.gstPercent').optional().isFloat({ min: 0 }).withMessage('GST % must be a non-negative number'),
  body('items.*.quantity').optional().isInt({ min: 1 }).withMessage('Quantity must be a whole number of at least 1'),
  body('dueDate').optional().isISO8601(),
];

module.exports = { invoiceFromProposalValidator, quotationValidator, directInvoiceValidator, combinedInvoiceValidator };
