const router = require('express').Router();
const { createNotice, listNotices, updateNotice, deleteNotice } = require('../controllers/noticeController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

router.use(verifyToken);

router.post('/', requireAdmin, createNotice);
router.get('/', listNotices);
router.put('/:id', requireAdmin, updateNotice);
router.delete('/:id', requireAdmin, deleteNotice);

module.exports = router;
