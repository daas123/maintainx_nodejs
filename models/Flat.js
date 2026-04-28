const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const Flat = sequelize.define('Flat', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.UUID, allowNull: false },
  flatNumber: { type: DataTypes.STRING, allowNull: false },
  floor: { type: DataTypes.INTEGER, allowNull: true },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true, allowNull: false },
}, {
  tableName: 'flats',
  underscored: true,
  indexes: [{ unique: true, fields: ['society_id', 'flat_number'] }],
});

module.exports = Flat;
