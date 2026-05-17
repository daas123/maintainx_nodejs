const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Notice = sequelize.define('Notice', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: false },
  postedById: { type: DataTypes.UUID, allowNull: false },
  title: { type: DataTypes.STRING, allowNull: false },
  body: { type: DataTypes.TEXT, allowNull: false },
  type: {
    type: DataTypes.ENUM('NOTICE', 'ANNOUNCEMENT', 'ALERT', 'EVENT'),
    defaultValue: 'NOTICE',
    allowNull: false,
  },
}, { tableName: 'notices', underscored: true });

module.exports = Notice;
