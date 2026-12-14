const mongoose = require('mongoose');
const { PERMISSION_ROLES, PERMISSION_MODULES } = require('../config/constants');

// Phase D-2: one document per role (never Sales Agent - see
// PERMISSION_ROLES), each holding one entry per module with a boolean per
// action. Seeded once (scripts/seedRolePermissions.js) from the exact
// hardcoded role sets every migrated route already used before D-2 - this
// collection does not invent new permissions, it makes existing ones data-
// driven instead of hardcoded. bulkDelete seeds to false everywhere (no
// bulk-action UI exists anywhere in this app yet) and must be explicitly
// granted by an Admin, never implied by singleDelete.
const modulePermissionSchema = new mongoose.Schema(
  {
    module: { type: String, required: true, enum: PERMISSION_MODULES },
    view: { type: Boolean, default: false },
    create: { type: Boolean, default: false },
    edit: { type: Boolean, default: false },
    singleDelete: { type: Boolean, default: false },
    bulkDelete: { type: Boolean, default: false },
    restore: { type: Boolean, default: false },
  },
  { _id: false }
);

const rolePermissionSchema = new mongoose.Schema(
  {
    role: { type: String, required: true, unique: true, enum: PERMISSION_ROLES },
    modules: [modulePermissionSchema],
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('RolePermission', rolePermissionSchema);
