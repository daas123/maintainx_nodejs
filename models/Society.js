const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Society = sequelize.define('Society', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  name: { type: DataTypes.STRING, allowNull: false },
  address: { type: DataTypes.TEXT, allowNull: false },
  city: { type: DataTypes.STRING, allowNull: false },
  adminCode: { type: DataTypes.STRING(8), allowNull: false },
}, { tableName: 'societies', underscored: true });

module.exports = Society;
