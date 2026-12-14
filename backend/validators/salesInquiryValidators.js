const { body } = require('express-validator');
const { SALES_INQUIRY_SOURCE, SALES_INQUIRY_STATUS, INQUIRY_PRIORITY, FOLLOW_UP_OUTCOMES } = require('../config/constants');
const { isWholeRupee } = require('../utils/money');

// All business/product fields are entered manually - productName is the
// only required product field (a product never needs to exist in
// Inventory). Prices are optional but, when given, must be valid numbers.
const salesInquiryValidator = [
  body('contactName').trim().notEmpty().withMessage('Contact name is required'),
  body('phone').trim().notEmpty().withMessage('Phone is required'),
  body('email').optional({ checkFalsy: true }).isEmail().withMessage('Invalid email'),
  body('address').optional({ checkFalsy: true }).isString(),
  body('productName').trim().notEmpty().withMessage('Product name / description is required'),
  body('productId').optional({ checkFalsy: true }).isString(),
  body('item').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid item reference'),
  body('brand').optional({ checkFalsy: true }).isString(),
  body('category').optional({ checkFalsy: true }).isString(),
  body('model').optional({ checkFalsy: true }).isString(),
  // Phase INV-D: same convention as Item's own length/width/height
  // (checkFalsy - 0 is treated as "not provided", never a meaningful size).
  body('length').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Length must be a non-negative number'),
  body('width').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Width must be a non-negative number'),
  body('height').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Height must be a non-negative number'),
  body('specifications').optional({ checkFalsy: true }).isString(),
  body('quantity').optional({ checkFalsy: true }).isFloat({ min: 0.01 }).withMessage('Quantity must be a positive number'),
  body('expectedPrice').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Expected price must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('Expected price must be a whole Rupee amount (no decimal places)'),
  body('mrp').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('MRP must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('MRP must be a whole Rupee amount (no decimal places)'),
  body('hrMartPrice').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('HR Mart Price must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('HR Mart Price must be a whole Rupee amount (no decimal places)'),
  body('source').optional().isIn(SALES_INQUIRY_SOURCE).withMessage('Invalid source'),
  body('status').optional().isIn(SALES_INQUIRY_STATUS).withMessage('Invalid status'),
  body('priority').optional().isIn(INQUIRY_PRIORITY).withMessage('Invalid priority'),
];

const statusUpdateValidator = [
  body('status').isIn(SALES_INQUIRY_STATUS).withMessage('Invalid status'),
];

const followUpOutcomeValidator = [
  body('outcome').isIn(FOLLOW_UP_OUTCOMES).withMessage('Invalid follow-up outcome'),
  body('notes').optional({ checkFalsy: true }).isString(),
];

module.exports = { salesInquiryValidator, statusUpdateValidator, followUpOutcomeValidator };
