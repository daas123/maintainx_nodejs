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
  getFlatPendingRequests,
  approveFlatMemberRequest,
  rejectFlatMemberRequest,
  getMyFlatMembers,
  unlinkMyFlatMember,
  otpLogin
} = require('../controllers/authController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

router.post('/register', register);
router.post('/login', login);
router.post('/otp-login', otpLogin);
router.get('/me', verifyToken, getMe);
router.put('/me', verifyToken, updateMe);

// Multi-Flat / Multi-Building context routes
router.get('/my-flats', verifyToken, getMyFlats);
router.post('/switch-flat/:flatId', verifyToken, switchFlat);
router.post('/add-flat', verifyToken, addFlat);

// Flat Owner approval & member management routes (for Primary Flat Owners)
router.get('/flat-pending-requests', verifyToken, getFlatPendingRequests);
router.post('/flat-requests/:userFlatId/approve', verifyToken, approveFlatMemberRequest);
router.post('/flat-requests/:userFlatId/reject', verifyToken, rejectFlatMemberRequest);
router.get('/flat-members/:flatId', verifyToken, getMyFlatMembers);
router.delete('/flat-members/:flatId/:userFlatId', verifyToken, unlinkMyFlatMember);

// Admin approval endpoints
router.get('/pending-requests', verifyToken, requireAdmin, getPendingRequests);
router.post('/approve-request/:userFlatId', verifyToken, requireAdmin, approveRequest);
router.post('/reject-request/:userFlatId', verifyToken, requireAdmin, rejectRequest);

module.exports = router;
