const { DataTypes, Op } = require('sequelize');
const sequelize = require('../config/db');

const Flat = sequelize.define('Flat', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  societyId: { type: DataTypes.INTEGER, allowNull: false },
  wing: { type: DataTypes.STRING, allowNull: true, defaultValue: 'Main' },
  flatNumber: { type: DataTypes.STRING, allowNull: false },
  type: { type: DataTypes.ENUM('FLAT', 'SHOP', 'OTHER'), defaultValue: 'FLAT' },
  floor: { type: DataTypes.INTEGER, allowNull: true },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true, allowNull: false },
  ownerName: { type: DataTypes.STRING, allowNull: true },
  ownerPhone: { type: DataTypes.STRING, allowNull: true },
  residentType: { type: DataTypes.ENUM('OWNER', 'TENANT'), defaultValue: 'OWNER', allowNull: false },
  registrationNo: { type: DataTypes.STRING, allowNull: true },
  isAppRegistered: { type: DataTypes.BOOLEAN, defaultValue: false, allowNull: false },
  registrationSource: { type: DataTypes.ENUM('APP_SELF', 'ADMIN_MANUAL', 'OFFLINE'), defaultValue: 'OFFLINE', allowNull: false },
  maxAccounts: { type: DataTypes.INTEGER, defaultValue: 5, allowNull: false },
}, {
  tableName: 'flats',
  underscored: true,
  indexes: [{ unique: true, fields: ['society_id', 'wing', 'flat_number'] }],
  hooks: {
    beforeValidate: (flat) => {
      if (flat.flatNumber) {
        flat.flatNumber = String(flat.flatNumber).trim();
      }
      if (flat.wing !== undefined) {
        flat.wing = (flat.wing && String(flat.wing).trim().length > 0)
          ? String(flat.wing).trim()
          : 'Main';
      }
    },
  },
  validate: {
    async checkUniqueInWing() {
      if (!this.flatNumber || !this.societyId) return;
      const cleanFlat = String(this.flatNumber).trim();
      const cleanWing = (this.wing && String(this.wing).trim().length > 0) ? String(this.wing).trim() : 'Main';
      const where = {
        societyId: this.societyId,
        flatNumber: cleanFlat,
        wing: cleanWing,
      };
      if (this.id) {
        where.id = { [Op.ne]: this.id };
      }
      const duplicate = await Flat.findOne({ where });
      if (duplicate) {
        throw new Error(`Flat ${cleanFlat} already exists in Wing ${cleanWing}. Duplicate flat entries in the same wing are strictly prohibited.`);
      }
    },
  },
});

module.exports = Flat;
