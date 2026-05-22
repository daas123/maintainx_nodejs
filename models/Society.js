const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Society = sequelize.define('Society', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  name: { type: DataTypes.STRING, allowNull: false },
  address: { type: DataTypes.TEXT, allowNull: false },
  city: { type: DataTypes.STRING, allowNull: false },
  pincode: { type: DataTypes.STRING, allowNull: false },
  adminCode: { type: DataTypes.STRING(8), allowNull: false },
  buildingCode: { type: DataTypes.STRING(6), allowNull: false, unique: true },
}, { tableName: 'societies', underscored: true });

module.exports = Society;
