const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const UserFlat = sequelize.define('UserFlat', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  userId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'user_id',
  },
  flatId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'flat_id',
  },
  societyId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'society_id',
  },
  role: {
    type: DataTypes.ENUM('OWNER', 'RESIDENT'),
    defaultValue: 'OWNER',
    allowNull: false,
  },
  status: {
    type: DataTypes.ENUM('PENDING', 'APPROVED', 'REJECTED'),
    defaultValue: 'APPROVED',
    allowNull: false,
  },
  approvalTarget: {
    type: DataTypes.ENUM('BUILDING_ADMIN', 'FLAT_OWNER'),
    defaultValue: 'BUILDING_ADMIN',
    allowNull: false,
    field: 'approval_target',
  },
  isPrimaryOwner: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    allowNull: false,
    field: 'is_primary_owner',
  },
  notes: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  approvalDate: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'approval_date',
  },
  approvedById: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'approved_by_id',
  },
}, {
  tableName: 'user_flats',
  underscored: true,
  indexes: [
    {
      unique: true,
      fields: ['user_id', 'flat_id'],
    },
  ],
});

module.exports = UserFlat;
