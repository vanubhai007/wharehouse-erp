const { body } = require('express-validator');
const { isWholeRupee } = require('../utils/money');

const refurbishmentValidator = [
  body('item').notEmpty().withMessage('Item is required'),
  body('workDescription').trim().notEmpty().withMessage('Work description is required'),
  body('assignedTo').trim().notEmpty().withMessage('Assigned staff/vendor is required'),
  body('startDate').notEmpty().withMessage('Start date is required'),
  body('repairCost').optional().isFloat({ min: 0 }).withMessage('Repair cost must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('Repair cost must be a whole Rupee amount (no decimal places)'),
];

module.exports = { refurbishmentValidator };
