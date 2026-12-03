const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const SuperAdminUser = sequelize.define('SuperAdminUser', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
    validate: { isEmail: true },
  },
  phone: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  password: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  role: {
    type: DataTypes.ENUM('SUPER_ADMIN', 'OPS_MANAGER', 'SUPPORT_STAFF', 'AUDITOR'),
    defaultValue: 'SUPPORT_STAFF',
    allowNull: false,
  },
  /**
   * Granular permissions array, e.g.:
   * [
   *   'MANAGE_BUILDINGS',
   *   'MANAGE_FLATS',
   *   'MANAGE_RESIDENTS',
   *   'VIEW_FINANCIALS',
   *   'OVERRIDE_MAINTENANCE',
   *   'MANAGE_EXPENSES',
   *   'MANAGE_STAFF',
   *   'VIEW_AUDIT_LOGS'
   * ]
   */
  permissions: {
    type: DataTypes.JSONB,
    defaultValue: [],
    allowNull: false,
  },
  assignedSocieties: {
    type: DataTypes.JSONB,
    defaultValue: [], // empty means all societies
    allowNull: false,
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    allowNull: false,
  },
  lastLogin: {
    type: DataTypes.DATE,
    allowNull: true,
  },
}, {
  tableName: 'super_admin_users',
  underscored: true,
  timestamps: true,
});

module.exports = SuperAdminUser;
