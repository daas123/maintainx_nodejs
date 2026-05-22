const router = require('express').Router();
const { getHelpData } = require('../controllers/helpController');

// GET /api/help - Public route to fetch FAQs and Support Contacts
router.get('/', getHelpData);

module.exports = router;
