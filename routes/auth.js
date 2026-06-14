const router = require('express').Router();
const {
  register,
  login,
  getMe,
  updateMe,
  getMyFlats,
  switchFlat,
  addFlat,
  getPendingRequests,
  approveRequest,
  rejectRequest,
  otpLogin
} = require('../controllers/authController');
const { verifyToken } = require('../middleware/auth');

router.post('/register', register);
router.post('/login', login);
router.post('/otp-login', otpLogin);
router.get('/me', verifyToken, getMe);
router.put('/me', verifyToken, updateMe);

// Multi-Flat / Multi-Building context routes
router.get('/my-flats', verifyToken, getMyFlats);
router.post('/switch-flat/:flatId', verifyToken, switchFlat);
router.post('/add-flat', verifyToken, addFlat);

// Admin approval endpoints
router.get('/pending-requests', verifyToken, getPendingRequests);
router.post('/approve-request/:userFlatId', verifyToken, approveRequest);
router.post('/reject-request/:userFlatId', verifyToken, rejectRequest);

module.exports = router;
