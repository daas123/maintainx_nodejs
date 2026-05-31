const router = require('express').Router();
const { register, login, getMe, updateMe, getMyFlats, switchFlat, addFlat } = require('../controllers/authController');
const { verifyToken } = require('../middleware/auth');

router.post('/register', register);
router.post('/login', login);
router.get('/me', verifyToken, getMe);
router.put('/me', verifyToken, updateMe);

// Multi-Flat / Multi-Building context routes
router.get('/my-flats', verifyToken, getMyFlats);
router.post('/switch-flat/:flatId', verifyToken, switchFlat);
router.post('/add-flat', verifyToken, addFlat);

module.exports = router;
