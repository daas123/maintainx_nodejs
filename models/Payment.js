const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Payment = sequelize.define('Payment', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: false },
  userId: { type: DataTypes.UUID, allowNull: false },
  billId: { type: DataTypes.UUID, allowNull: false, unique: true },
  amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  method: {
    type: DataTypes.ENUM('UPI', 'CARD', 'CASH', 'NET_BANKING'),
    allowNull: false,
  },
  transactionId: { type: DataTypes.STRING, allowNull: true },
  status: {
    type: DataTypes.ENUM('PENDING', 'SUCCESS', 'FAILED'),
    defaultValue: 'PENDING',
    allowNull: false,
  },
  paidAt: { type: DataTypes.DATE, allowNull: true },
}, { tableName: 'payments', underscored: true });

module.exports = Payment;
