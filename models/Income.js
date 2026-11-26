const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Income = sequelize.define('Income', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: false },
  createdById: { type: DataTypes.UUID, allowNull: false },
  category: {
    type: DataTypes.ENUM(
      'SHOP_RENT', 'TERRACE_RENT', 'COMMUNITY_HALL', 'PARKING_RENT', 'ADVERTISEMENT', 'OTHER'
    ),
    defaultValue: 'OTHER',
    allowNull: false,
  },
  title: { type: DataTypes.STRING, allowNull: false },
  amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  payerName: { type: DataTypes.STRING, allowNull: true },
  month: {
    type: DataTypes.INTEGER,
    allowNull: false,
    validate: { min: 1, max: 12 },
  },
  year: { type: DataTypes.INTEGER, allowNull: false },
  paymentMethod: {
    type: DataTypes.ENUM('UPI', 'CARD', 'CASH', 'NET_BANKING', 'CHEQUE'),
    defaultValue: 'NET_BANKING',
    allowNull: false,
  },
  receiptNo: { type: DataTypes.STRING, allowNull: true },
  notes: { type: DataTypes.TEXT, allowNull: true },
  isRecurring: { type: DataTypes.BOOLEAN, defaultValue: false },
}, { tableName: 'incomes', underscored: true });

module.exports = Income;
