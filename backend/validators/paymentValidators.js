const { body } = require('express-validator');
const { PAYMENT_DIRECTION } = require('../config/constants');
const { isWholeRupee } = require('../utils/money');

const paymentValidator = [
  body('direction').isIn(PAYMENT_DIRECTION).withMessage('Invalid payment direction'),
  // Final Change Phase, Change 3: a directly user-entered Rupee amount.
  // Reported, not silently worked around: an Invoice's grandTotal can
  // still legitimately be fractional (GST math on a whole-rupee taxable
  // amount), so a single whole-rupee payment may not always bring a
  // balance to exactly zero - a disclosed limitation of the owner's own
  // requirement, not a bug; existing partial-payment/outstanding-balance
  // tracking is unaffected.
  body('amount').isFloat({ gt: 0 }).withMessage('Amount must be greater than 0')
    .bail().custom(isWholeRupee).withMessage('Amount must be a whole Rupee amount (no decimal places)'),
];

module.exports = { paymentValidator };
