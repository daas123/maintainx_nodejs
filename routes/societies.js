const router = require('express').Router();
const { createSociety, listSocieties, getSociety, verifyBuildingCode } = require('../controllers/societyController');
const { verifyToken } = require('../middleware/auth');

router.post('/', createSociety);          // Public — anyone can register a new building
router.get('/', listSocieties);           // Public — search and registration
router.get('/verify-code/:code', verifyBuildingCode); // Public — verify 6-digit code
router.get('/:id', verifyToken, getSociety);

module.exports = router;
