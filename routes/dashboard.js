const router = require('express').Router();
const { getDashboardData } = require('../controllers/dashboardController');
const { verifyToken } = require('../middleware/auth');

// GET /api/dashboard - Authenticated endpoint for the Home Tab
router.get('/', verifyToken, getDashboardData);

module.exports = router;
