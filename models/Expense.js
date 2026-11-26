const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Expense = sequelize.define('Expense', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: false },
  createdById: { type: DataTypes.UUID, allowNull: false },
  category: {
    type: DataTypes.ENUM(
      'ELECTRICITY', 'WATER', 'CLEANING', 'AMC', 'REPAIRS', 'SECURITY', 'LIFT', 'OTHER'
    ),
    allowNull: false,
  },
  amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  month: {
    type: DataTypes.INTEGER,
    allowNull: false,
    validate: { min: 1, max: 12 },
  },
  year: { type: DataTypes.INTEGER, allowNull: false },
  isRecurring: { type: DataTypes.BOOLEAN, defaultValue: false },
}, { tableName: 'expenses', underscored: true });

module.exports = Expense;
