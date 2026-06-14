const { Rule, User } = require('../models');

// ─── POST /api/rules ──────────────────────────────────────────────────────────
const createRule = async (req, res) => {
  try {
    const { title, description, order = 0 } = req.body;
    if (!title || !description) {
      return res.status(400).json({ success: false, message: 'title and description are required.' });
    }
    const rule = await Rule.create({
      societyId: req.user.societyId, updatedById: req.user.userId,
      title, description, order: parseInt(order),
    });
    res.status(201).json({ success: true, message: 'Rule added.', data: rule });
  } catch (err) {
    console.error('CreateRule error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/rules ───────────────────────────────────────────────────────────
const listRules = async (req, res) => {
  try {
    const societyId = req.user.societyId;
    if (!societyId) {
      return res.json({ success: true, count: 0, data: [] });
    }

    const rules = await Rule.findAll({
      where: { societyId },
      include: [{ model: User, as: 'updatedBy', attributes: ['name'] }],
      order: [['order', 'ASC'], ['createdAt', 'ASC']],
    });
    res.json({ success: true, count: rules.length, data: rules });
  } catch (err) {
    console.error('ListRules error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PUT /api/rules/:id ───────────────────────────────────────────────────────
const updateRule = async (req, res) => {
  try {
    const rule = await Rule.findByPk(req.params.id);
    if (!rule || rule.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Rule not found.' });
    }
    const { title, description, order } = req.body;
    await rule.update({
      ...(title && { title }),
      ...(description && { description }),
      ...(order !== undefined && { order: parseInt(order) }),
      updatedById: req.user.userId,
    });
    res.json({ success: true, message: 'Rule updated.', data: rule });
  } catch (err) {
    console.error('UpdateRule error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── DELETE /api/rules/:id ────────────────────────────────────────────────────
const deleteRule = async (req, res) => {
  try {
    const rule = await Rule.findByPk(req.params.id);
    if (!rule || rule.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Rule not found.' });
    }
    await rule.destroy();
    res.json({ success: true, message: 'Rule deleted.' });
  } catch (err) {
    console.error('DeleteRule error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { createRule, listRules, updateRule, deleteRule };
