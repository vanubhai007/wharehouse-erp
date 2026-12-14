const { body } = require('express-validator');
const { isWholeRupee } = require('../utils/money');

const dispatchValidator = [
  body('saleProposal').notEmpty().withMessage('Sale proposal is required'),
  body('deliveryAddress').trim().notEmpty().withMessage('Delivery address is required'),
  body('outboundLogisticsCost').optional().isFloat({ min: 0 }).withMessage('Outbound logistics cost must be a non-negative number')
    .bail().custom(isWholeRupee).withMessage('Outbound logistics cost must be a whole Rupee amount (no decimal places)'),
];

module.exports = { dispatchValidator };
