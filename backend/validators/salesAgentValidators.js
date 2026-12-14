const { body } = require('express-validator');

const salesAgentValidator = [
  body('name').trim().notEmpty().withMessage('Name is required'),
  body('email').isEmail().withMessage('A valid email is required'),
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  body('commissionPercent').isFloat({ min: 0, max: 100 }).withMessage('Commission percent must be between 0 and 100'),
];

const commissionValidator = [
  body('commissionPercent').isFloat({ min: 0, max: 100 }).withMessage('Commission percent must be between 0 and 100'),
];

// Phase Y: profile-edit only (name/phone/email/address/isActive) - every
// field is optional since a PUT may update just one of them, but any field
// that IS present must still be well-formed. agentId/password/commissionPercent
// are deliberately never accepted here - the Login ID is permanent (enforced
// by the controller simply never reading req.body.agentId), and commission
// stays exclusively on its own separately-permissioned endpoint.
const salesAgentUpdateValidator = [
  body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
  body('phone').optional({ checkFalsy: true }).trim(),
  body('email').optional({ checkFalsy: true }).isEmail().withMessage('A valid email is required'),
  body('address').optional({ checkFalsy: true }).trim(),
  body('isActive').optional().isBoolean().withMessage('isActive must be a boolean'),
];

module.exports = { salesAgentValidator, commissionValidator, salesAgentUpdateValidator };
