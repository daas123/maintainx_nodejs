const router = require('express').Router();
const { createExpense, listExpenses, getSummary, updateExpense, deleteExpense } = require('../controllers/expenseController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

router.use(verifyToken);

// summary must come before /:id to avoid route collision
router.get('/summary', getSummary);
router.get('/', listExpenses);
router.post('/', requireAdmin, createExpense);
router.put('/:id', requireAdmin, updateExpense);
router.delete('/:id', requireAdmin, deleteExpense);

module.exports = router;
