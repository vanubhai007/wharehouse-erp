const express = require('express');
const ctrl = require('../controllers/approvalController');
const { protect, authorize } = require('../middleware/auth');
const { APPROVAL_ROLES } = require('../config/constants');

const router = express.Router();
router.use(protect);
// View and decide are both restricted to the same role set - the approval
// queue (including owner contact details populated into it) is not visible
// to roles outside Admin/Owner-Approver/Warehouse Manager.
router.use(authorize(...APPROVAL_ROLES));

router.get('/pending', ctrl.listPending);
router.get('/', ctrl.listAll);
router.post('/:id/decide', ctrl.decide);

module.exports = router;
