const { body } = require('express-validator');
const { SALES_INQUIRY_SOURCE, BUYER_ENQUIRY_STATUS, INQUIRY_PRIORITY } = require('../config/constants');
const { isWholeRupee } = require('../utils/money');

// All buyer/product fields are entered manually - a user does not need to
// select an existing Buyer or Inventory record. Prices are optional but,
// when given, must be valid numbers.
const buyerEnquiryValidator = [
  body('buyerName').trim().notEmpty().withMessage('Buyer name is required'),
  body('phone').trim().notEmpty().withMessage('Phone is required'),
  body('email').optional({ checkFalsy: true }).isEmail().withMessage('Invalid email'),
  body('address').optional({ checkFalsy: true }).isString(),
  body('productName').trim().notEmpty().withMessage('Product name / description is required'),
  body('productId').optional({ checkFalsy: true }).isString(),
  body('item').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid item reference'),
  body('quantity').optional({ checkFalsy: true }).isFloat({ min: 0.01 }).withMessage('Quantity must be a positive number'),
  body('expectedPrice').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Expected price must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('Expected price must be a whole Rupee amount (no decimal places)'),
  body('mrp').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('MRP must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('MRP must be a whole Rupee amount (no decimal places)'),
  body('hrMartPrice').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('HR Mart Price must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('HR Mart Price must be a whole Rupee amount (no decimal places)'),
  // proposedPrice: entered here to seed the first negotiationHistory entry
  // (see buyerController.createEnquiry) - addNegotiation (no validator
  // chain of its own) checks the same rule inline for later offers.
  body('proposedPrice').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Proposed price must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('Proposed price must be a whole Rupee amount (no decimal places)'),
  body('source').optional().isIn(SALES_INQUIRY_SOURCE).withMessage('Invalid source'),
  body('status').optional().isIn(BUYER_ENQUIRY_STATUS).withMessage('Invalid status'),
  body('priority').optional().isIn(INQUIRY_PRIORITY).withMessage('Invalid priority'),
];

module.exports = { buyerEnquiryValidator };
