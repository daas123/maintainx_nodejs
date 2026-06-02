const router = require('express').Router();
const { getPendingRequests, approveRequest, rejectRequest } = require('../controllers/authController');
const { generateBills, listBills, updateBillStatus } = require('../controllers/billController');
const { createExpense, listExpenses } = require('../controllers/expenseController');
const { createNotice, deleteNotice } = require('../controllers/noticeController');
const { createRule, deleteRule } = require('../controllers/ruleController');
const { listFlats } = require('../controllers/flatController');

const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

// Require authentication and ADMIN role for all routes in this namespace
router.use(verifyToken);
router.use(requireAdmin);

// Onboarding verifications
router.get('/pending-requests', getPendingRequests);
router.post('/approve-request/:userFlatId', approveRequest);
router.post('/reject-request/:userFlatId', rejectRequest);

// Flat metrics
router.get('/flats', listFlats);

// Maintenance billing
router.get('/bills', listBills);
router.post('/bills/generate', generateBills);
router.patch('/bills/:id/status', updateBillStatus);

// Society expenses
router.get('/expenses', listExpenses);
router.post('/expenses', createExpense);

// Notice board manager
router.post('/notices', createNotice);
router.delete('/notices/:id', deleteNotice);

// Guideline rules manager
router.post('/rules', createRule);
router.delete('/rules/:id', deleteRule);

module.exports = router;
