const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const User = sequelize.define('User', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: false },
  flatId: { type: DataTypes.UUID, allowNull: true, unique: true },
  name: { type: DataTypes.STRING, allowNull: false },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
    validate: { isEmail: true },
  },
  password: { type: DataTypes.STRING, allowNull: false },
  phone: { type: DataTypes.STRING, allowNull: true, unique: true },
  role: { type: DataTypes.ENUM('ADMIN', 'OWNER'), defaultValue: 'OWNER', allowNull: false },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true, allowNull: false },
}, { tableName: 'users', underscored: true });

module.exports = User;
