const router = require('express').Router();
const { getPendingRequests, approveRequest, rejectRequest } = require('../controllers/authController');
const { generateBills, listBills, updateBillStatus, adjustBill } = require('../controllers/billController');
const { createExpense, listExpenses, updateExpense, deleteExpense } = require('../controllers/expenseController');
const { createNotice, deleteNotice } = require('../controllers/noticeController');
const { createRule, deleteRule } = require('../controllers/ruleController');
const { listFlats, manualRegisterFlat, getFlatAccounts, unlinkFlatAccount, updateFlatAccountsLimit, updateFlatOwnerDetails } = require('../controllers/flatController');
const { createIncome, listIncomes, deleteIncome } = require('../controllers/incomeController');
const { getAdminCommitteeFlats, updateFlatCommitteeRole, toggleFlatAdminAccess } = require('../controllers/committeeController');

const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

// Require authentication and ADMIN role for all routes in this namespace
router.use(verifyToken);
router.use(requireAdmin);

// Onboarding verifications
router.get('/pending-requests', getPendingRequests);
router.post('/approve-request/:userFlatId', approveRequest);
router.post('/reject-request/:userFlatId', rejectRequest);

// Flat metrics, accounts management & pre-registration
router.get('/flats', listFlats);
router.post('/flats/manual-register', manualRegisterFlat);
router.get('/flats/:id/accounts', getFlatAccounts);
router.delete('/flats/:id/accounts/:userFlatId', unlinkFlatAccount);
router.patch('/flats/:id/max-accounts', updateFlatAccountsLimit);
router.patch('/flats/:id/owner', updateFlatOwnerDetails);

// Maintenance billing
router.get('/bills', listBills);
router.post('/bills/generate', generateBills);
router.patch('/bills/:id/status', updateBillStatus);
router.patch('/bills/:id/adjust', adjustBill);

// Society expenses
router.get('/expenses', listExpenses);
router.post('/expenses', createExpense);
router.put('/expenses/:id', updateExpense);
router.delete('/expenses/:id', deleteExpense);

// Other society revenue (Shop rent, terrace rent, etc.)
router.get('/incomes', listIncomes);
router.post('/incomes', createIncome);
router.delete('/incomes/:id', deleteIncome);

// Notice board manager
router.post('/notices', createNotice);
router.delete('/notices/:id', deleteNotice);

// Guideline rules manager
router.post('/rules', createRule);
router.delete('/rules/:id', deleteRule);

// Society Core Committee & Admin Access management (Chairman, Secretary, Treasurer, Committee Members)
router.get('/committee', getAdminCommitteeFlats);
router.put('/committee/:flatId/role', updateFlatCommitteeRole);
router.post('/committee/:flatId/toggle-admin', toggleFlatAdminAccess);

module.exports = router;
