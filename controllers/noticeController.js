const { Notice, User } = require('../models');

const VALID_TYPES = ['NOTICE', 'ANNOUNCEMENT', 'ALERT', 'EVENT'];

// ─── POST /api/notices ────────────────────────────────────────────────────────
const createNotice = async (req, res) => {
  try {
    const title = req.body.title;
    const body = req.body.body || req.body.content;
    const type = req.body.type || 'NOTICE';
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
const defaultAnnouncements = [
  {
    title: 'Water Supply Interruption',
    body: 'Water supply will be suspended tomorrow from 10 AM to 4 PM for overhead tank cleaning. Please plan ahead and store sufficient water.',
    type: 'ALERT',
    createdAt: (() => {
      const d = new Date();
      d.setHours(10, 0, 0, 0);
      return d;
    })(),
  },
  {
    title: 'Lift A Servicing',
    body: 'Lift A in the main wing will be under routine maintenance on Saturday. Please use Lift B during this period.',
    type: 'ANNOUNCEMENT',
    createdAt: (() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return d;
    })(),
  },
  {
    title: 'Diwali Celebration Meeting',
    body: 'All residents are invited to the clubhouse to discuss the upcoming Diwali celebrations and cultural events.',
    type: 'EVENT',
    createdAt: new Date(2023, 9, 10, 18, 30, 0),
  },
];

const listNotices = async (req, res) => {
  try {
    const societyId = req.user.societyId;
    const userId = req.user.userId;

    if (!societyId) {
      return res.json({ success: true, count: 0, data: [] });
    }

    // 1. Check if notices exist for this society. If not, auto-seed defaults.
    let notices = await Notice.findAll({
      where: { societyId },
      include: [{ model: User, as: 'postedBy', attributes: ['name', 'role'] }],
      order: [['createdAt', 'DESC']],
    });

    if (notices.length === 0) {
      console.log(`No notices found for society ${societyId}. Auto-seeding defaults...`);
      const listToCreate = defaultAnnouncements.map(ann => ({
        societyId,
        postedById: userId,
        title: ann.title,
        body: ann.body,
        type: ann.type,
        createdAt: ann.createdAt,
      }));
      await Notice.bulkCreate(listToCreate);

      // Refetch
      notices = await Notice.findAll({
        where: { societyId },
        include: [{ model: User, as: 'postedBy', attributes: ['name', 'role'] }],
        order: [['createdAt', 'DESC']],
      });
    }

    // 2. Query filter params and dynamic mapping
    let targetType = req.query.type ? req.query.type.toUpperCase() : null;
    let filteredNotices = notices;

    if (targetType && targetType !== 'ALL') {
      let dbType = null;
      if (targetType === 'URGENT' || targetType === 'ALERT') {
        dbType = 'ALERT';
      } else if (targetType === 'MAINTENANCE' || targetType === 'ANNOUNCEMENT') {
        dbType = 'ANNOUNCEMENT';
      } else if (targetType === 'EVENT') {
        dbType = 'EVENT';
      } else if (targetType === 'NOTICE') {
        dbType = 'NOTICE';
      }

      if (dbType) {
        filteredNotices = notices.filter(n => n.type === dbType);
      }
    }

    // 3. Format response matching exactly the mobile design
    const formatted = filteredNotices.map(n => {
      const ageMs = Date.now() - new Date(n.createdAt).getTime();
      const ageHours = ageMs / (1000 * 60 * 60);

      const date = new Date(n.createdAt);
      const hours = date.getHours();
      const minutes = date.getMinutes();
      const ampm = hours >= 12 ? 'PM' : 'AM';
      const formattedHours = hours % 12 || 12;
      const formattedMinutes = minutes < 10 ? '0' + minutes : minutes;
      const timeStr = `${formattedHours}:${formattedMinutes} ${ampm}`;

      let timestamp = 'Today, 10:00 AM';
      const todayDate = new Date();
      const yesterdayDate = new Date(Date.now() - 86400000);

      if (ageHours < 24 && date.getDate() === todayDate.getDate() && date.getMonth() === todayDate.getMonth() && date.getFullYear() === todayDate.getFullYear()) {
        timestamp = `Today, ${timeStr}`;
      } else if (date.getDate() === yesterdayDate.getDate() && date.getMonth() === yesterdayDate.getMonth() && date.getFullYear() === yesterdayDate.getFullYear()) {
        timestamp = 'Yesterday';
      } else {
        timestamp = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      }

      let tag = 'Notice';
      if (n.type === 'ALERT') tag = 'Urgent';
      if (n.type === 'ANNOUNCEMENT') tag = 'Maintenance';
      if (n.type === 'EVENT') tag = 'Event';

      return {
        id: n.id,
        tag,
        title: n.title,
        body: n.body,
        timestamp,
        type: n.type,
        createdAt: n.createdAt,
        postedBy: n.postedBy ? { name: n.postedBy.name, role: n.postedBy.role } : null
      };
    });

    res.json({ success: true, count: formatted.length, data: formatted });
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
