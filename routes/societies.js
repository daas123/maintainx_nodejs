const router = require('express').Router();
const { createSociety, listSocieties, getSociety } = require('../controllers/societyController');
const { verifyToken } = require('../middleware/auth');

router.post('/', createSociety);          // Public — anyone can register a new building
router.get('/', listSocieties);           // Public — used in registration dropdown
router.get('/:id', verifyToken, getSociety);

module.exports = router;
