const crypto = require('crypto');
const { Op } = require('sequelize');
const { Society, Flat, User } = require('../models');

// ─── POST /api/societies ──────────────────────────────────────────────────────
const createSociety = async (req, res) => {
  try {
    const { name, address, city } = req.body;
    if (!name || !address || !city) {
      return res.status(400).json({ success: false, message: 'name, address, and city are required.' });
    }
    const adminCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const society = await Society.create({ name, address, city, adminCode });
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
      attributes: ['id', 'name', 'city', 'address', 'createdAt'],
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
