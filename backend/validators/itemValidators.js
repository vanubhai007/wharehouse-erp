const { body } = require('express-validator');
const { isWholeRupee } = require('../utils/money');

const itemValidator = [
  body('name').trim().notEmpty().withMessage('Item name is required'),
  body('category').trim().notEmpty().withMessage('Category is required'),
  body('owner').notEmpty().withMessage('Owner/customer is required'),
  body('purchaseCost')
    .isFloat({ min: 0 }).withMessage('Purchase cost must be a non-negative number')
    .bail()
    .custom(isWholeRupee).withMessage('Purchase cost must be a whole Rupee amount (no decimal places)'),
  body('trackingType').optional().isIn(['Serialized', 'Batch']),
  // Phase INV-B: for a 'Batch' item, `quantity` is the quantity being
  // received in THIS request (the new batch's own size) - zero or negative
  // is meaningless for a real stock-in and is now rejected. A 'Serialized'
  // item keeps the original, looser rule (0 remains valid - quantity is
  // not a meaningful concept for an individually-tracked unit).
  body('quantity')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('Quantity must be a non-negative number')
    .bail()
    .custom((value, { req }) => {
      if (req.body.trackingType === 'Batch' && Number(value) <= 0) {
        throw new Error('A batch quantity must be greater than zero');
      }
      return true;
    }),
  body('mrp').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('MRP must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('MRP must be a whole Rupee amount (no decimal places)'),
  body('hrMartPrice').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('HR Mart Price must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('HR Mart Price must be a whole Rupee amount (no decimal places)'),
  body('estimatedResaleValue').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Estimated resale value must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('Estimated resale value must be a whole Rupee amount (no decimal places)'),
  // Phase INV-A: dimensions (ft). `checkFalsy: true` mirrors mrp/hrMartPrice
  // above, not quantity's plain `optional()` - a dimension of exactly 0 ft
  // describes nothing physically real (unlike a quantity of 0, which is a
  // meaningful "none in stock" value), so 0 is treated the same as "not
  // provided" here, consistent with this codebase's existing precedent for
  // optional measurement/price fields where 0 is not a meaningful value.
  // A genuinely negative value is always rejected either way.
  body('length').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Length must be a non-negative number'),
  body('width').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Width must be a non-negative number'),
  body('height').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Height must be a non-negative number'),
];

const statusChangeValidator = [
  body('status').notEmpty().withMessage('Target status is required'),
];

module.exports = { itemValidator, statusChangeValidator };
