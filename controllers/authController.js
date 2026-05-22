const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { User, Society, Flat } = require('../models');

// ─── Helper ───────────────────────────────────────────────────────────────────
const generateToken = (user) =>
  jwt.sign(
    { userId: user.id, societyId: user.societyId, role: user.role, flatId: user.flatId || null },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );

// ─── POST /api/auth/register ──────────────────────────────────────────────────
const register = async (req, res) => {
  try {
    const { name, email, password, phone, societyId, role = 'OWNER', flatNumber, adminCode } = req.body;

    if (!name || !email || !password || !societyId) {
      return res.status(400).json({ success: false, message: 'name, email, password, and societyId are required.' });
    }

    const society = await Society.findByPk(societyId);
    if (!society) return res.status(404).json({ success: false, message: 'Society not found.' });

    const existing = await User.findOne({ where: { email } });
    if (existing) return res.status(409).json({ success: false, message: 'Email is already registered.' });

    let flatId = null;
    const normalizedRole = role.toUpperCase();

    if (normalizedRole === 'ADMIN') {
      if (!adminCode || adminCode !== society.adminCode) {
        return res.status(403).json({ success: false, message: 'Invalid admin code.' });
      }
    } else {
      if (!flatNumber) {
        return res.status(400).json({ success: false, message: 'flatNumber is required for owners.' });
      }
      const flat = await Flat.findOne({ where: { societyId, flatNumber: String(flatNumber) } });
      if (!flat) return res.status(404).json({ success: false, message: `Flat ${flatNumber} not found in this society.` });
      if (!flat.isActive) return res.status(400).json({ success: false, message: 'This flat is not active.' });

      const flatOwner = await User.findOne({ where: { flatId: flat.id } });
      if (flatOwner) return res.status(409).json({ success: false, message: 'This flat already has a registered owner.' });
      flatId = flat.id;
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const user = await User.create({
      name, email, password: hashedPassword,
      phone: phone || null, role: normalizedRole, societyId, flatId,
    });

    const safeUser = user.toJSON();
    delete safeUser.password;
    const token = generateToken(safeUser);

    res.status(201).json({ success: true, message: 'Registration successful.', data: { user: safeUser, token } });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── POST /api/auth/login ─────────────────────────────────────────────────────
const login = async (req, res) => {
  try {
    const { email, phone, identifier, password } = req.body;
    const loginValue = email || phone || identifier;

    if (!loginValue || !password) {
      return res.status(400).json({ success: false, message: 'Email/phone and password are required.' });
    }

    const user = await User.findOne({
      where: {
        [Op.or]: [
          { email: loginValue },
          { phone: loginValue }
        ]
      },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor'] },
      ],
    });

    if (!user || !user.isActive) {
      return res.status(401).json({ success: false, message: 'Invalid email/phone or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(401).json({ success: false, message: 'Invalid email/phone or password.' });

    const safeUser = user.toJSON();
    delete safeUser.password;
    const token = generateToken(safeUser);

    res.json({ success: true, message: 'Login successful.', data: { user: safeUser, token } });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/auth/me ─────────────────────────────────────────────────────────
const getMe = async (req, res) => {
  try {
    const user = await User.findByPk(req.user.userId, {
      attributes: { exclude: ['password'] },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city', 'address'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor'] },
      ],
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    res.json({ success: true, data: user });
  } catch (err) {
    console.error('GetMe error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PUT /api/auth/me ─────────────────────────────────────────────────────────
const updateMe = async (req, res) => {
  try {
    const { name, phone, currentPassword, newPassword } = req.body;
    const updateData = {};

    if (name) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone;

    if (newPassword) {
      if (!currentPassword) {
        return res.status(400).json({ success: false, message: 'currentPassword is required to change password.' });
      }
      const user = await User.findByPk(req.user.userId);
      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
      updateData.password = await bcrypt.hash(newPassword, 12);
    }

    await User.update(updateData, { where: { id: req.user.userId } });
    const updated = await User.findByPk(req.user.userId, { attributes: { exclude: ['password'] } });
    res.json({ success: true, message: 'Profile updated.', data: updated });
  } catch (err) {
    console.error('UpdateMe error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { register, login, getMe, updateMe };
