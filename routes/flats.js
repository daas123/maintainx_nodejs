const router = require('express').Router();
const { createFlat, listFlats, getFlat, updateFlat, deleteFlat } = require('../controllers/flatController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

router.use(verifyToken);

router.post('/', requireAdmin, createFlat);
router.get('/', requireAdmin, listFlats);
router.get('/:id', getFlat);
router.put('/:id', requireAdmin, updateFlat);
router.delete('/:id', requireAdmin, deleteFlat);

module.exports = router;
