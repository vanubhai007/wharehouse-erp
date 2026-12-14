const express = require('express');
const ctrl = require('../controllers/permissionController');
const { protect, authorize } = require('../middleware/auth');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

// Self-service, any authenticated role - registered before the Admin-only
// gate below so every role (other than Sales Agent, blocked earlier by the
// existing allowlist) can read their own permissions.
router.get('/mine', ctrl.listMyPermissions);

// Hardcoded Admin-only, deliberately never routed through authorizeModule -
// see permissionController.js's own comment for why that matters.
router.use(authorize(ROLES.ADMIN));

router.get('/', ctrl.listPermissions);
// role is accepted in the body, not as a URL path segment - two of the six
// permission-matrix roles ('Sales/Buyer Manager', 'Owner/Approver') contain
// a literal '/', which a raw :role path param cannot represent as a single
// segment (Express would split it into two path segments instead).
router.put('/', ctrl.updatePermissions);

module.exports = router;
