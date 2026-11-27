const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const MaintenanceBill = sequelize.define('MaintenanceBill', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: false },
  flatId: { type: DataTypes.UUID, allowNull: false },
  month: { type: DataTypes.INTEGER, allowNull: false },
  year: { type: DataTypes.INTEGER, allowNull: false },
  baseAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  lateFee: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0 },
  fineAmount: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0 },
  fineReason: { type: DataTypes.STRING, allowNull: true },
  deductionAmount: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0 },
  deductionReason: { type: DataTypes.STRING, allowNull: true },
  breakdown: {
    type: DataTypes.JSON,
    allowNull: true,
    defaultValue: [],
  },
  totalAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  billNo: { type: DataTypes.STRING, allowNull: true },
  billDate: { type: DataTypes.DATE, allowNull: true },
  dueDate: { type: DataTypes.DATE, allowNull: false },
  status: {
    type: DataTypes.ENUM('PENDING', 'PAID', 'OVERDUE'),
    defaultValue: 'PENDING',
    allowNull: false,
  },
  statusHistory: {
    type: DataTypes.JSON,
    allowNull: true,
    defaultValue: [],
  },
}, {
  tableName: 'maintenance_bills',
  underscored: true,
  indexes: [{ unique: true, fields: ['flat_id', 'month', 'year'] }],
});

module.exports = MaintenanceBill;
