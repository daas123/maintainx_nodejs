const { fn, col } = require('sequelize');
const { Expense, User } = require('../models');

const VALID_CATEGORIES = ['ELECTRICITY', 'WATER', 'CLEANING', 'AMC', 'REPAIRS', 'SECURITY', 'LIFT', 'OTHER'];

// ─── POST /api/expenses ───────────────────────────────────────────────────────
const createExpense = async (req, res) => {
  try {
    const { category, amount, description, month, year } = req.body;
    const societyId = req.user.societyId;

    if (!category || amount === undefined || !month || !year) {
      return res.status(400).json({ success: false, message: 'category, amount, month, and year are required.' });
    }

    const cat = category.toUpperCase();
    if (!VALID_CATEGORIES.includes(cat)) {
      return res.status(400).json({ success: false, message: `Invalid category. Use: ${VALID_CATEGORIES.join(', ')}` });
    }

    const m = parseInt(month);
    if (m < 1 || m > 12) return res.status(400).json({ success: false, message: 'month must be 1–12.' });

    const expense = await Expense.create({
      societyId, createdById: req.user.userId, category: cat,
      amount: parseFloat(amount), description: description || null,
      month: m, year: parseInt(year),
    });

    const result = await Expense.findByPk(expense.id, {
      include: [{ model: User, as: 'createdBy', attributes: ['name'] }],
    });
    res.status(201).json({ success: true, message: 'Expense added.', data: result });
  } catch (err) {
    console.error('CreateExpense error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/expenses ────────────────────────────────────────────────────────
const listExpenses = async (req, res) => {
  try {
    const { month, year, category } = req.query;
    const where = { societyId: req.user.societyId };
    if (month) where.month = parseInt(month);
    if (year) where.year = parseInt(year);
    if (category) where.category = category.toUpperCase();

    const expenses = await Expense.findAll({
      where,
      include: [{ model: User, as: 'createdBy', attributes: ['name'] }],
      order: [['year', 'DESC'], ['month', 'DESC'], ['createdAt', 'DESC']],
    });

    const total = expenses.reduce((sum, e) => sum + parseFloat(e.amount), 0);
    res.json({ success: true, count: expenses.length, total, data: expenses });
  } catch (err) {
    console.error('ListExpenses error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/expenses/summary ────────────────────────────────────────────────
const getSummary = async (req, res) => {
  try {
    const { month, year } = req.query;
    if (!year) return res.status(400).json({ success: false, message: 'year is required.' });

    const where = { societyId: req.user.societyId, year: parseInt(year) };
    if (month) where.month = parseInt(month);

    // Group by category with totals
    const byCategory = await Expense.findAll({
      where,
      attributes: [
        'category',
        [fn('SUM', col('amount')), 'total'],
        [fn('COUNT', col('id')), 'count'],
      ],
      group: ['category'],
      order: [[fn('SUM', col('amount')), 'DESC']],
      raw: true,
    });

    // Monthly totals for the whole year
    const byMonth = await Expense.findAll({
      where: { societyId: req.user.societyId, year: parseInt(year) },
      attributes: ['month', [fn('SUM', col('amount')), 'total']],
      group: ['month'],
      order: [['month', 'ASC']],
      raw: true,
    });

    const totalAmount = byCategory.reduce((s, g) => s + parseFloat(g.total || 0), 0);

    res.json({
      success: true,
      data: {
        year: parseInt(year),
        month: month ? parseInt(month) : null,
        totalAmount,
        byCategory: byCategory.map((g) => ({
          category: g.category,
          total: parseFloat(g.total || 0),
          count: parseInt(g.count),
          percentage: totalAmount > 0
            ? +((parseFloat(g.total || 0) / totalAmount * 100).toFixed(2))
            : 0,
        })),
        byMonth: byMonth.map((g) => ({ month: g.month, total: parseFloat(g.total || 0) })),
      },
    });
  } catch (err) {
    console.error('GetSummary error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PUT /api/expenses/:id ────────────────────────────────────────────────────
const updateExpense = async (req, res) => {
  try {
    const expense = await Expense.findByPk(req.params.id);
    if (!expense || expense.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Expense not found.' });
    }
    const { category, amount, description, month, year } = req.body;
    await expense.update({
      ...(category && { category: category.toUpperCase() }),
      ...(amount !== undefined && { amount: parseFloat(amount) }),
      ...(description !== undefined && { description }),
      ...(month && { month: parseInt(month) }),
      ...(year && { year: parseInt(year) }),
    });
    res.json({ success: true, message: 'Expense updated.', data: expense });
  } catch (err) {
    console.error('UpdateExpense error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── DELETE /api/expenses/:id ─────────────────────────────────────────────────
const deleteExpense = async (req, res) => {
  try {
    const expense = await Expense.findByPk(req.params.id);
    if (!expense || expense.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Expense not found.' });
    }
    await expense.destroy();
    res.json({ success: true, message: 'Expense deleted.' });
  } catch (err) {
    console.error('DeleteExpense error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { createExpense, listExpenses, getSummary, updateExpense, deleteExpense };
