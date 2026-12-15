const { fn, col } = require('sequelize');
const { Expense, User } = require('../models');

const VALID_CATEGORIES = ['ELECTRICITY', 'WATER', 'CLEANING', 'AMC', 'REPAIRS', 'SECURITY', 'LIFT', 'OTHER'];

// ─── POST /api/expenses ───────────────────────────────────────────────────────
const createExpense = async (req, res) => {
  try {
    const { category, amount, description, month, year, isRecurring } = req.body;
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

    const recurring = isRecurring === true || isRecurring === 'true' || isRecurring === 1;

    const expense = await Expense.create({
      societyId, createdById: req.user.userId, category: cat,
      amount: parseFloat(amount), description: description || null,
      month: m, year: parseInt(year),
      isRecurring: recurring,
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
    const societyId = req.user.societyId;

    if (!societyId) {
      return res.json({
        success: true,
        metadata: {
          filterPeriod: '',
          totalExpenses: '₹0',
          comparisonText: '0% vs last month',
          breakdown: []
        },
        availableMonths: [],
        availableYears: [new Date().getFullYear()],
        data: []
      });
    }

    // 1. Identify target month and year to query
    let targetMonth = month ? parseInt(month) : null;
    let targetYear = year ? parseInt(year) : null;

    // Default to the latest month and year if completely empty
    if (!targetYear && !targetMonth) {
      const latestExpense = await Expense.findOne({
        where: { societyId },
        order: [['year', 'DESC'], ['month', 'DESC']]
      });
      if (latestExpense) {
        targetMonth = latestExpense.month;
        targetYear = latestExpense.year;
      } else {
        targetMonth = new Date().getMonth() + 1;
        targetYear = new Date().getFullYear();
      }
    } else if (!targetYear) {
      // If month is specified but not year, default to the latest year that has expenses, or current year
      const latestExpense = await Expense.findOne({
        where: { societyId },
        order: [['year', 'DESC']]
      });
      targetYear = latestExpense ? latestExpense.year : new Date().getFullYear();
    }

    // Auto-replicate recurring expenses for target period if not already present
    if (societyId && targetMonth && targetYear) {
      const targetPeriod = targetYear * 12 + targetMonth;
      const recurringExpenses = await Expense.findAll({
        where: { societyId, isRecurring: true }
      });

      const processedKeys = new Set();
      for (const rec of recurringExpenses) {
        const recPeriod = rec.year * 12 + rec.month;
        if (recPeriod <= targetPeriod) {
          const key = `${rec.category}_${rec.description || ''}_${rec.amount}`;
          if (!processedKeys.has(key)) {
            processedKeys.add(key);
            const exists = await Expense.findOne({
              where: {
                societyId,
                month: targetMonth,
                year: targetYear,
                category: rec.category,
                description: rec.description || null,
              }
            });
            if (!exists) {
              await Expense.create({
                societyId,
                createdById: rec.createdById,
                category: rec.category,
                amount: rec.amount,
                description: rec.description,
                month: targetMonth,
                year: targetYear,
                isRecurring: true,
              });
            }
          }
        }
      }
    }

    // 2. Query expenses for the selected period
    const where = { societyId };
    if (targetYear) where.year = targetYear;
    if (targetMonth) where.month = targetMonth;
    if (category) where.category = category.toUpperCase();

    const expenses = await Expense.findAll({
      where,
      include: [{ model: User, as: 'createdBy', attributes: ['name'] }],
      order: [['createdAt', 'DESC']],
    });

    const totalAmount = expenses.reduce((sum, e) => sum + parseFloat(e.amount), 0);

    // 3. Dynamic Comparison Logic (C vs L)
    let comparisonText = '0% vs last month';
    if (targetMonth && targetYear) {
      const lastMonth = targetMonth === 1 ? 12 : targetMonth - 1;
      const lastYear = targetMonth === 1 ? targetYear - 1 : targetYear;

      const lastMonthSum = await Expense.sum('amount', {
        where: { societyId, month: lastMonth, year: lastYear }
      }) || 0;

      const L = parseFloat(lastMonthSum);
      const C = totalAmount;

      if (L > 0) {
        const diffPercent = Math.round(((L - C) / L) * 100);
        if (C < L) {
          comparisonText = `↓ ${diffPercent}% vs last month`;
        } else if (C > L) {
          comparisonText = `↑ ${Math.abs(diffPercent)}% vs last month`;
        } else {
          comparisonText = '0% vs last month';
        }
      } else {
        comparisonText = '0% vs last month';
      }
    } else if (targetYear) {
      // Year-over-Year comparison
      const lastYear = targetYear - 1;
      const lastYearSum = await Expense.sum('amount', {
        where: { societyId, year: lastYear }
      }) || 0;

      const L = parseFloat(lastYearSum);
      const C = totalAmount;

      if (L > 0) {
        const diffPercent = Math.round(((L - C) / L) * 100);
        if (C < L) {
          comparisonText = `↓ ${diffPercent}% vs last year`;
        } else if (C > L) {
          comparisonText = `↑ ${Math.abs(diffPercent)}% vs last year`;
        } else {
          comparisonText = '0% vs last year';
        }
      } else {
        comparisonText = '0% vs last year';
      }
    }

    // 4. Breakdown calculation
    const categoryTotals = {};
    expenses.forEach(e => {
      const cat = e.category;
      categoryTotals[cat] = (categoryTotals[cat] || 0) + parseFloat(e.amount);
    });

    const breakdown = Object.keys(categoryTotals).map(cat => {
      const amt = categoryTotals[cat];
      const pct = totalAmount > 0 ? Math.round((amt / totalAmount) * 100) : 0;
      
      let label = cat.charAt(0) + cat.slice(1).toLowerCase();
      if (cat === 'ELECTRICITY') label = 'Electricity';
      if (cat === 'WATER') label = 'Water';
      if (cat === 'CLEANING') label = 'Housekeeping';
      if (cat === 'AMC') label = 'Elevator/AMC';
      
      return {
        category: cat,
        label,
        amount: amt,
        percentage: pct
      };
    }).sort((a, b) => b.percentage - a.percentage);

    // 5. Unique Months & Years for UI Dropdowns/Filters
    const allExpenses = await Expense.findAll({
      where: { societyId },
      attributes: ['month', 'year'],
      group: ['month', 'year'],
      order: [['year', 'DESC'], ['month', 'DESC']]
    });

    const monthNamesList = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const availableMonths = allExpenses.map(e => `${monthNamesList[e.month - 1]} ${e.year}`);
    const uniqueYears = Array.from(new Set(allExpenses.map(e => e.year))).sort((a, b) => b - a);

    // Check if target period has already been billed into maintenance bills
    const { MaintenanceBill } = require('../models');
    const billedPeriodCount = await MaintenanceBill.count({
      where: {
        societyId,
        month: targetMonth,
        year: targetYear,
      },
    });
    const isPeriodBilled = billedPeriodCount > 0;

    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    const isCurrentPeriod = targetMonth === currentMonth && targetYear === currentYear;

    // 6. Format Expense Ledger items exactly as shown in the mobile card design
    const formattedLedger = expenses.map(e => {
      let title = e.description || e.category;
      let subtitle = 'Society maintenance charges';
      
      if (e.category === 'ELECTRICITY') {
        title = 'Electricity Bill';
        subtitle = e.description || 'Common areas & lifts';
      } else if (e.category === 'WATER') {
        title = 'Water Supply';
        subtitle = e.description || 'Municipal charges';
      } else if (e.category === 'CLEANING') {
        title = 'Housekeeping';
        subtitle = e.description || 'Monthly salary';
      } else if (e.category === 'AMC') {
        title = 'Elevator AMC';
        subtitle = e.description || 'Quarterly maintenance';
      }

      const formattedDate = new Date(e.createdAt).toLocaleDateString('en-US', { month: 'short', day: '2-digit' });
      const isItemCurrentMonth = e.month === currentMonth && e.year === currentYear;
      const isItemEditable = isItemCurrentMonth && !isPeriodBilled;
      
      return {
        id: e.id,
        title,
        subtitle,
        amount: `₹${parseFloat(e.amount).toLocaleString('en-IN')}`,
        rawAmount: parseFloat(e.amount),
        description: e.description || '',
        date: `Paid on ${formattedDate}`,
        category: e.category,
        month: e.month,
        year: e.year,
        isRecurring: e.isRecurring === true,
        isBilled: isPeriodBilled,
        isEditable: isItemEditable,
      };
    });

    res.json({
      success: true,
      metadata: {
        filterPeriod: targetMonth ? `${monthNamesList[targetMonth - 1]} ${targetYear}` : `${targetYear}`,
        totalExpenses: `₹${totalAmount.toLocaleString('en-IN')}`,
        comparisonText,
        breakdown,
        isBilled: isPeriodBilled,
        isCurrentMonth: isCurrentPeriod,
        isEditable: isCurrentPeriod && !isPeriodBilled,
      },
      availableMonths,
      availableYears: uniqueYears.length > 0 ? uniqueYears : [new Date().getFullYear()],
      data: formattedLedger
    });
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
    if (!expense || parseInt(expense.societyId, 10) !== parseInt(req.user.societyId, 10)) {
      return res.status(404).json({ success: false, message: 'Expense not found.' });
    }

    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();

    // STRICT RULE: Building Admins can only edit unbilled expenses for the current month.
    // Once a month closes or its bills are generated, only Super Admin can edit.
    if (expense.month !== currentMonth || expense.year !== currentYear) {
      return res.status(403).json({
        success: false,
        message: `Expense is locked. Only current month (${currentMonth}/${currentYear}) unbilled expenses can be edited; only Super Admin can edit past/closed months.`,
      });
    }

    const { MaintenanceBill } = require('../models');
    const billedCount = await MaintenanceBill.count({
      where: {
        societyId: expense.societyId,
        month: expense.month,
        year: expense.year,
      },
    });

    if (billedCount > 0) {
      return res.status(403).json({
        success: false,
        message: `Bills for ${expense.month}/${expense.year} have already been generated. Only Super Admin can edit billed expenses.`,
      });
    }

    const { category, amount, description, month, year, isRecurring } = req.body;
    if (month !== undefined || year !== undefined) {
      const targetM = month !== undefined ? parseInt(month, 10) : expense.month;
      const targetY = year !== undefined ? parseInt(year, 10) : expense.year;
      if (targetM !== currentMonth || targetY !== currentYear) {
        return res.status(403).json({
          success: false,
          message: `Building Admin can only edit current month (${currentMonth}/${currentYear}) expenses. Contact Super Admin to change period.`,
        });
      }
    }

    if (category) {
      const cat = category.toUpperCase();
      if (!VALID_CATEGORIES.includes(cat)) {
        return res.status(400).json({ success: false, message: `Invalid category. Use: ${VALID_CATEGORIES.join(', ')}` });
      }
      expense.category = cat;
    }

    if (amount !== undefined) {
      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ success: false, message: 'Amount must be a positive number.' });
      }
      expense.amount = parsedAmount;
    }

    if (description !== undefined) {
      expense.description = description ? String(description).trim() : null;
    }

    if (isRecurring !== undefined) {
      expense.isRecurring = isRecurring === true || isRecurring === 'true' || isRecurring === 1;
    }

    await expense.save();

    res.json({
      success: true,
      message: 'Expense updated successfully.',
      data: expense,
    });
  } catch (err) {
    console.error('UpdateExpense error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── DELETE /api/expenses/:id ─────────────────────────────────────────────────
const deleteExpense = async (req, res) => {
  try {
    const expense = await Expense.findByPk(req.params.id);
    if (!expense || parseInt(expense.societyId, 10) !== parseInt(req.user.societyId, 10)) {
      return res.status(404).json({ success: false, message: 'Expense not found.' });
    }

    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();

    if (expense.month !== currentMonth || expense.year !== currentYear) {
      return res.status(403).json({
        success: false,
        message: `Only current month (${currentMonth}/${currentYear}) unbilled expenses can be deleted by Building Admin. Only Super Admin can delete past/closed months.`,
      });
    }

    const { MaintenanceBill } = require('../models');
    const billedCount = await MaintenanceBill.count({
      where: {
        societyId: expense.societyId,
        month: expense.month,
        year: expense.year,
      },
    });

    if (billedCount > 0) {
      return res.status(403).json({
        success: false,
        message: `Bills for ${expense.month}/${expense.year} have already been generated. Only Super Admin can delete billed expenses.`,
      });
    }

    await expense.destroy();
    res.json({ success: true, message: 'Expense deleted successfully.' });
  } catch (err) {
    console.error('DeleteExpense error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { createExpense, listExpenses, getSummary, updateExpense, deleteExpense };
