const { body } = require('express-validator');
const { ALL_ROLES } = require('../config/constants');

// A Sales Agent logs in with their Agent ID instead of an email - exactly
// one of the two identifiers must be present.
const loginValidator = [
  body().custom((value) => {
    if (!value.email && !value.agentId) {
      throw new Error('Email or Agent ID is required');
    }
    return true;
  }),
  body('email').optional().isEmail().withMessage('A valid email is required'),
  body('agentId').optional().isString().trim().notEmpty().withMessage('Agent ID is required'),
  body('password').notEmpty().withMessage('Password is required'),
];

const registerValidator = [
  body('name').trim().notEmpty().withMessage('Name is required'),
  body('email').isEmail().withMessage('A valid email is required'),
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  body('role').isIn(ALL_ROLES).withMessage('Invalid role'),
];

const forgotPasswordValidator = [body('email').isEmail().withMessage('A valid email is required')];

const resetPasswordValidator = [
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
];

// Phase H: currentPassword is conditionally required (only when the caller
// is NOT under a forced password change) - that depends on req.user, which
// isn't available to a plain field validator, so it's enforced in the
// controller itself; this layer only validates newPassword's shape.
const changePasswordValidator = [
  body('newPassword').isString().withMessage('New password is required').bail().isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  body('currentPassword').optional().isString(),
];

// Public sign-up / email verification. Emails are trimmed and lower-cased
// (the same form the User model stores) - no other rewriting, so the address
// that receives the code is exactly the one entered.
const signupEmail = () =>
  body('email').isString().withMessage('A valid email address is required').bail().trim().toLowerCase()
    .isLength({ max: 254 }).withMessage('Email address is too long').bail()
    .isEmail().withMessage('A valid email address is required');

const signupValidator = [
  body('name').isString().withMessage('Name is required').bail().trim().isLength({ min: 2, max: 100 }).withMessage('Name must be 2-100 characters'),
  signupEmail(),
  body('password').isString().withMessage('Password is required').bail().isLength({ min: 8, max: 128 }).withMessage('Password must be 8-128 characters'),
];

const verifyEmailValidator = [
  signupEmail(),
  body('code').isString().withMessage('Enter the 6-digit code').bail().trim().matches(/^\d{6}$/).withMessage('Enter the 6-digit code'),
  body('password').isString().withMessage('Password is required').bail().isLength({ min: 1, max: 128 }).withMessage('Password is required'),
];

const resendVerificationValidator = [signupEmail()];

// Phase D-1B: at least one of theme/language must be present (same
// either-or shape as loginValidator's email/agentId check above), and each
// supplied value, if present, must be exactly one of the approved enum
// values - this is the first validation layer; the Mongoose schema enum on
// User.themePreference/languagePreference is the second.
const preferencesValidator = [
  body().custom((value) => {
    if (value.theme === undefined && value.language === undefined) {
      throw new Error('At least one of theme or language is required');
    }
    return true;
  }),
  body('theme').optional().isIn(['light', 'dark']).withMessage('Theme must be light or dark'),
  body('language').optional().isIn(['en', 'hi', 'gu']).withMessage('Language must be en, hi or gu'),
];

module.exports = {
  loginValidator,
  registerValidator,
  forgotPasswordValidator,
  resetPasswordValidator,
  changePasswordValidator,
  signupValidator,
  verifyEmailValidator,
  resendVerificationValidator,
  preferencesValidator,
};
