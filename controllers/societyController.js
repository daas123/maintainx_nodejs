const crypto = require('crypto');
const { Op } = require('sequelize');
const { Society, Flat, User } = require('../models');

// ─── POST /api/societies ──────────────────────────────────────────────────────
const createSociety = async (req, res) => {
  try {
    const { name, address, city, pincode, wings } = req.body;
    if (!name || !address || !city || !pincode) {
      return res.status(400).json({ success: false, message: 'name, address, city, and pincode are required.' });
    }
    const adminCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const society = await Society.create({ name, address, city, pincode, adminCode });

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
      data: { society, adminCode, note: '⚠️  Share this adminCode with your building admin. Shown only once!' },
    });
  } catch (err) {
    console.error('CreateSociety error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/societies  (public – for registration dropdown) ─────────────────
const listSocieties = async (req, res) => {
  try {
    const where = req.query.city
      ? { city: { [Op.iLike]: `%${req.query.city}%` } }
      : {};

    const societies = await Society.findAll({
      where,
      attributes: ['id', 'name', 'city', 'pincode', 'address', 'createdAt'],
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

module.exports = { createSociety, listSocieties, getSociety };
