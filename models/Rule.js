const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Rule = sequelize.define('Rule', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: false },
  updatedById: { type: DataTypes.UUID, allowNull: false },
  title: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: false },
  order: { type: DataTypes.INTEGER, defaultValue: 0 },
}, { tableName: 'rules', underscored: true });

module.exports = Rule;
