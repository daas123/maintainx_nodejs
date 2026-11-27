const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const User = sequelize.define('User', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: true },
  flatId: { type: DataTypes.UUID, allowNull: true },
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
}, {
  tableName: 'users',
  underscored: true,
  validate: {
    residentMustIncludeFlatAndBuilding() {
      if (this.role !== 'ADMIN') {
        if (!this.societyId) {
          throw new Error('Resident accounts must be associated with a valid building (societyId). Account creation rejected.');
        }
        if (!this.flatId) {
          throw new Error('Resident accounts must include a flat number (flatId). Account creation without a flat number is strictly prohibited.');
        }
      }
    },
  },
});

module.exports = User;
