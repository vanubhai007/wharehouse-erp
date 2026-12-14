const { body } = require('express-validator');
const { isWholeRupee } = require('../utils/money');

const saleProposalValidator = [
  body('item').notEmpty().withMessage('Item is required'),
  body('buyer').notEmpty().withMessage('Buyer is required'),
  body('proposedPrice').isFloat({ gt: 0 }).withMessage('Proposed price must be greater than 0')
    .bail().custom(isWholeRupee).withMessage('Proposed price must be a whole Rupee amount (no decimal places)'),
  body('discountAmount').optional().isFloat({ min: 0 })
    .bail().custom(isWholeRupee).withMessage('Discount amount must be a whole Rupee amount (no decimal places)'),
  body('gstPercent').optional().isFloat({ min: 0 }),
  // Phase INV-C: must be a whole number of units - zero, negative or
  // fractional quantities are never meaningful for a sale.
  body('quantity').optional().isInt({ min: 1 }).withMessage('Quantity must be a whole number of at least 1'),
  body('idempotencyKey').optional().isString().isLength({ max: 200 }),
];

module.exports = { saleProposalValidator };
