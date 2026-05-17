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
  totalAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  dueDate: { type: DataTypes.DATE, allowNull: false },
  status: {
    type: DataTypes.ENUM('PENDING', 'PAID', 'OVERDUE'),
    defaultValue: 'PENDING',
    allowNull: false,
  },
}, {
  tableName: 'maintenance_bills',
  underscored: true,
  indexes: [{ unique: true, fields: ['flat_id', 'month', 'year'] }],
});

module.exports = MaintenanceBill;
