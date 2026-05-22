const crypto = require('crypto');
const { Op } = require('sequelize');
const { Society, Flat, User } = require('../models');

// ─── Helper to generate a unique 6-digit numeric building code ───────────────
const generateUniqueBuildingCode = async () => {
  let isUnique = false;
  let code;
  while (!isUnique) {
    code = Math.floor(100000 + Math.random() * 900000).toString();
    const existing = await Society.findOne({ where: { buildingCode: code } });
    if (!existing) {
      isUnique = true;
    }
  }
  return code;
};

// ─── POST /api/societies ──────────────────────────────────────────────────────
const createSociety = async (req, res) => {
  try {
    let { name, address, city, pincode, wings, buildingCode } = req.body;
    if (!name || !address || !city || !pincode) {
      return res.status(400).json({ success: false, message: 'name, address, city, and pincode are required.' });
    }

    if (!buildingCode) {
      buildingCode = await generateUniqueBuildingCode();
    } else {
      if (buildingCode.length !== 6 || !/^\d+$/.test(buildingCode)) {
        return res.status(400).json({ success: false, message: 'buildingCode must be a 6-digit numeric string.' });
      }
      const existing = await Society.findOne({ where: { buildingCode } });
      if (existing) {
        return res.status(409).json({ success: false, message: 'buildingCode already exists.' });
      }
    }

    const adminCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const society = await Society.create({ name, address, city, pincode, adminCode, buildingCode });

    if (wings && Array.isArray(wings)) {
      const unitsToCreate = [];
      for (const wing of wings) {
        const wingName = wing.name || null;
        if (wing.flats && Array.isArray(wing.flats)) {
          wing.flats.forEach(f => unitsToCreate.push({ societyId: society.id, wing: wingName, flatNumber: String(f), type: 'FLAT' }));
        }
        if (wing.shops && Array.isArray(wing.shops)) {
          wing.shops.forEach(s => unitsToCreate.push({ societyId: society.id, wing: wingName, flatNumber: String(s), type: 'SHOP' }));
        }
        if (wing.others && Array.isArray(wing.others)) {
          wing.others.forEach(o => unitsToCreate.push({ societyId: society.id, wing: wingName, flatNumber: String(o), type: 'OTHER' }));
        }
      }
      if (unitsToCreate.length > 0) {
        await Flat.bulkCreate(unitsToCreate);
      }
    }

    res.status(201).json({
      success: true,
      message: 'Society created successfully.',
      data: { society, adminCode, buildingCode: society.buildingCode, note: '⚠️  Share this adminCode with your building admin. Shown only once!' },
    });
  } catch (err) {
    console.error('CreateSociety error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/societies  (public – for search / registration) ────────────────
const listSocieties = async (req, res) => {
  try {
    const { search, city } = req.query;
    let where = {};

    if (search) {
      where = {
        [Op.or]: [
          { name: { [Op.iLike]: `%${search}%` } },
          { city: { [Op.iLike]: `%${search}%` } },
          { pincode: { [Op.iLike]: `%${search}%` } }
        ]
      };
    } else if (city) {
      where = { city: { [Op.iLike]: `%${city}%` } };
    }

    const societies = await Society.findAll({
      where,
      attributes: ['id', 'name', 'city', 'pincode', 'address', 'buildingCode', 'createdAt'],
      order: [['name', 'ASC']],
    });
    res.json({ success: true, count: societies.length, data: societies });
  } catch (err) {
    console.error('ListSocieties error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/societies/:id ───────────────────────────────────────────────────
const getSociety = async (req, res) => {
  try {
    const { id } = req.params;
    if (req.user.societyId !== id) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const society = await Society.findByPk(id, {
      include: [
        { model: Flat, as: 'flats', attributes: ['id'] },
        { model: User, as: 'users', attributes: ['id'] },
      ],
    });
    if (!society) return res.status(404).json({ success: false, message: 'Society not found.' });

    const data = society.toJSON();
    data.flatCount = data.flats.length;
    data.userCount = data.users.length;
    delete data.flats;
    delete data.users;
    if (req.user.role !== 'ADMIN') delete data.adminCode;

    res.json({ success: true, data });
  } catch (err) {
    console.error('GetSociety error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/societies/verify-code/:code [NEW] ───────────────────────────────
const verifyBuildingCode = async (req, res) => {
  try {
    const { code } = req.params;
    if (!code || code.length !== 6) {
      return res.status(400).json({ success: false, message: 'Please provide a valid 6-digit building code.' });
    }

    const society = await Society.findOne({
      where: { buildingCode: code },
      attributes: ['id', 'name', 'city', 'pincode', 'address', 'buildingCode']
    });

    if (!society) {
      return res.status(404).json({ success: false, message: 'No building found with this code.' });
    }

    res.json({ success: true, data: society });
  } catch (err) {
    console.error('VerifyBuildingCode error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { createSociety, listSocieties, getSociety, verifyBuildingCode };
