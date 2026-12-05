const router = require('express').Router();
const { verifyToken } = require('../middleware/auth');
const { getSocietyCommittee } = require('../controllers/committeeController');

router.use(verifyToken);

// Get live society committee members & key office bearers (Chairman, Secretary, Treasurer)
router.get('/', getSocietyCommittee);

module.exports = router;
