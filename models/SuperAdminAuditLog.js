const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const SuperAdminAuditLog = sequelize.define('SuperAdminAuditLog', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  adminId: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  adminEmail: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  action: {
    type: DataTypes.STRING,
    allowNull: false, // e.g. ONBOARD_SOCIETY, OVERRIDE_BILL, UNLINK_RESIDENT, UPDATE_STAFF_PERMS
  },
  targetSocietyId: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  targetEntity: {
    type: DataTypes.STRING,
    allowNull: true, // e.g. 'Society', 'MaintenanceBill', 'Flat', 'UserFlat', 'SuperAdminUser'
  },
  targetId: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  reason: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  diff: {
    type: DataTypes.JSONB,
    allowNull: true, // { before: {...}, after: {...} }
  },
  ipAddress: {
    type: DataTypes.STRING,
    allowNull: true,
  },
}, {
  tableName: 'super_admin_audit_logs',
  underscored: true,
  timestamps: true,
});

module.exports = SuperAdminAuditLog;
