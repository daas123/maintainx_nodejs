const { Flat, User, MaintenanceBill, Payment } = require('../models');

// ─── POST /api/flats ──────────────────────────────────────────────────────────
const createFlat = async (req, res) => {
  try {
    const { flatNumber, floor } = req.body;
    const societyId = req.user.societyId;
    if (!flatNumber) return res.status(400).json({ success: false, message: 'flatNumber is required.' });

    const flat = await Flat.create({
      societyId,
      flatNumber: String(flatNumber),
      floor: floor !== undefined ? parseInt(floor) : null,
    });
    res.status(201).json({ success: true, message: 'Flat created.', data: flat });
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ success: false, message: 'Flat number already exists in this society.' });
    }
    console.error('CreateFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/flats ───────────────────────────────────────────────────────────
const listFlats = async (req, res) => {
  try {
    const where = { societyId: req.user.societyId };
    if (req.query.isActive !== undefined) where.isActive = req.query.isActive === 'true';
    if (req.query.floor !== undefined) where.floor = parseInt(req.query.floor);

    const flats = await Flat.findAll({
      where,
      include: [{ model: User, as: 'owner', attributes: ['id', 'name', 'email', 'phone'] }],
      order: [['floor', 'ASC'], ['flatNumber', 'ASC']],
    });
    res.json({ success: true, count: flats.length, data: flats });
  } catch (err) {
    console.error('ListFlats error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/flats/:id ───────────────────────────────────────────────────────
const getFlat = async (req, res) => {
  try {
    const flat = await Flat.findByPk(req.params.id, {
      include: [
        { model: User, as: 'owner', attributes: ['id', 'name', 'email', 'phone'] },
        {
          model: MaintenanceBill, as: 'bills',
          limit: 12,
          order: [['year', 'DESC'], ['month', 'DESC']],
          include: [{ model: Payment, as: 'payment', attributes: ['paidAt', 'method', 'status'] }],
        },
      ],
    });

    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }
    res.json({ success: true, data: flat });
  } catch (err) {
    console.error('GetFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PUT /api/flats/:id ───────────────────────────────────────────────────────
const updateFlat = async (req, res) => {
  try {
    const flat = await Flat.findByPk(req.params.id);
    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const { flatNumber, floor, isActive } = req.body;
    await flat.update({
      ...(flatNumber && { flatNumber: String(flatNumber) }),
      ...(floor !== undefined && { floor: parseInt(floor) }),
      ...(isActive !== undefined && { isActive: Boolean(isActive) }),
    });
    res.json({ success: true, message: 'Flat updated.', data: flat });
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ success: false, message: 'Flat number already exists.' });
    }
    console.error('UpdateFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── DELETE /api/flats/:id  (soft delete) ────────────────────────────────────
const deleteFlat = async (req, res) => {
  try {
    const flat = await Flat.findByPk(req.params.id);
    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }
    await flat.update({ isActive: false });
    res.json({ success: true, message: 'Flat deactivated.' });
  } catch (err) {
    console.error('DeleteFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { createFlat, listFlats, getFlat, updateFlat, deleteFlat };
