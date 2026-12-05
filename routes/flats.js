const router = require('express').Router();
const { listFlats, getFlat } = require('../controllers/flatController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

const rejectNonSuperAdminStructureChange = (req, res) => {
  return res.status(403).json({
    success: false,
    message: 'Access denied: Only Super Admin can create, delete, or update building flat structure and wings.',
  });
};

router.use(verifyToken);

router.post('/', requireAdmin, rejectNonSuperAdminStructureChange);
router.get('/', requireAdmin, listFlats);
router.get('/:id', getFlat);
router.put('/:id', requireAdmin, rejectNonSuperAdminStructureChange);
router.delete('/:id', requireAdmin, rejectNonSuperAdminStructureChange);

module.exports = router;
