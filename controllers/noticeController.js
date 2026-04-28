const { Notice, User } = require('../models');

const VALID_TYPES = ['NOTICE', 'ANNOUNCEMENT', 'ALERT', 'EVENT'];

// ─── POST /api/notices ────────────────────────────────────────────────────────
const createNotice = async (req, res) => {
  try {
    const { title, body, type = 'NOTICE' } = req.body;
    if (!title || !body) {
      return res.status(400).json({ success: false, message: 'title and body are required.' });
    }
    const t = type.toUpperCase();
    if (!VALID_TYPES.includes(t)) {
      return res.status(400).json({ success: false, message: `type must be one of: ${VALID_TYPES.join(', ')}` });
    }
    const notice = await Notice.create({
      societyId: req.user.societyId, postedById: req.user.userId, title, body, type: t,
    });
    const result = await Notice.findByPk(notice.id, {
      include: [{ model: User, as: 'postedBy', attributes: ['name', 'role'] }],
    });
    res.status(201).json({ success: true, message: 'Notice posted.', data: result });
  } catch (err) {
    console.error('CreateNotice error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/notices ─────────────────────────────────────────────────────────
const listNotices = async (req, res) => {
  try {
    const where = { societyId: req.user.societyId };
    if (req.query.type) where.type = req.query.type.toUpperCase();

    const notices = await Notice.findAll({
      where,
      include: [{ model: User, as: 'postedBy', attributes: ['name', 'role'] }],
      order: [['createdAt', 'DESC']],
      limit: parseInt(req.query.limit || 50),
    });
    res.json({ success: true, count: notices.length, data: notices });
  } catch (err) {
    console.error('ListNotices error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PUT /api/notices/:id ─────────────────────────────────────────────────────
const updateNotice = async (req, res) => {
  try {
    const notice = await Notice.findByPk(req.params.id);
    if (!notice || notice.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Notice not found.' });
    }
    const { title, body, type } = req.body;
    await notice.update({
      ...(title && { title }),
      ...(body && { body }),
      ...(type && { type: type.toUpperCase() }),
    });
    res.json({ success: true, message: 'Notice updated.', data: notice });
  } catch (err) {
    console.error('UpdateNotice error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── DELETE /api/notices/:id ──────────────────────────────────────────────────
const deleteNotice = async (req, res) => {
  try {
    const notice = await Notice.findByPk(req.params.id);
    if (!notice || notice.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Notice not found.' });
    }
    await notice.destroy();
    res.json({ success: true, message: 'Notice deleted.' });
  } catch (err) {
    console.error('DeleteNotice error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { createNotice, listNotices, updateNotice, deleteNotice };
