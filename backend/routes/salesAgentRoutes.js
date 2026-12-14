const express = require('express');
const ctrl = require('../controllers/salesAgentController');
const validate = require('../middleware/validate');
const { salesAgentValidator, commissionValidator, salesAgentUpdateValidator } = require('../validators/salesAgentValidators');
const { protect, authorize } = require('../middleware/auth');
const { authorizeModule } = require('../middleware/authorizeModule');
const { ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);

// General agent management (name/phone/email/isActive, and creating the
// agent + its login account) is Admin-only today, now data-driven via the
// 'salesAgents' module (seeded Admin-only, matching exactly what was
// hardcoded before). Commission-rate changes stay entirely outside the
// matrix - canSetCommission is a per-user flag (User.canManageCommissions),
// not a role, and is structurally incompatible with a role-based matrix.
router.get('/', authorizeModule('salesAgents', 'view'), ctrl.listAgents);
router.post('/', authorizeModule('salesAgents', 'create'), salesAgentValidator, validate, ctrl.createAgent);
router.get('/:id', authorizeModule('salesAgents', 'view'), ctrl.getAgent);
router.put('/:id', authorizeModule('salesAgents', 'edit'), salesAgentUpdateValidator, validate, ctrl.updateAgent);
router.put('/:id/commission', commissionValidator, validate, ctrl.updateCommission);
// Phase Y: password management is Admin-only (static, not the data-driven
// matrix above) - matches userRoutes.js's identical hard rule for
// resetUserPassword, since a login-credential reset is more sensitive than
// ordinary profile/module edit permissions and has no 'edit' action to reuse.
router.post('/:id/reset-password', authorize(ROLES.ADMIN), ctrl.resetAgentPassword);
// D-1A Archive/Restore business logic is unchanged - only the
// authorization source moves to this dynamic lookup.
router.post('/:id/archive', authorizeModule('salesAgents', 'singleDelete'), ctrl.archiveAgent);
router.post('/:id/restore', authorizeModule('salesAgents', 'restore'), ctrl.restoreAgent);
// Final Change Phase, Change 4: same singleDelete permission slot as
// archive above.
router.delete('/:id', authorizeModule('salesAgents', 'singleDelete'), ctrl.deleteAgent);

module.exports = router;
