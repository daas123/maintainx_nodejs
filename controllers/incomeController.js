const { Income, User } = require('../models');

// ─── POST /api/admin/incomes  (Admin records other society revenue) ───────────
const createIncome = async (req, res) => {
  try {
    const {
      title,
      amount,
      category = 'OTHER',
      payerName,
      month,
      year,
      paymentMethod = 'NET_BANKING',
      notes,
      isRecurring = false,
    } = req.body;
    const societyId = req.user.societyId;
    const createdById = req.user.userId;

    if (!title || !amount || !month || !year) {
      return res.status(400).json({
        success: false,
        message: 'title, amount, month, and year are required.',
      });
    }

    const m = parseInt(month);
    const y = parseInt(year);
    if (m < 1 || m > 12) {
      return res.status(400).json({ success: false, message: 'month must be between 1 and 12.' });
    }

    const receiptNo = `REC-INC-${Date.now().toString().slice(-6)}`;
    const recurring = isRecurring === true || isRecurring === 'true' || isRecurring === 1;

    const income = await Income.create({
      societyId,
      createdById,
      title: title.trim(),
      amount: parseFloat(amount),
      category: category.toUpperCase(),
      payerName: payerName ? payerName.trim() : null,
      month: m,
      year: y,
      paymentMethod: paymentMethod.toUpperCase(),
      receiptNo,
      notes: notes ? notes.trim() : null,
      isRecurring: recurring,
    });

    res.status(201).json({
      success: true,
      message: '✅ Society income recorded successfully!',
      data: income,
    });
  } catch (err) {
    console.error('CreateIncome error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/admin/incomes  (List other society revenue) ─────────────────────
const listIncomes = async (req, res) => {
  try {
    const { month, year, category } = req.query;
    const societyId = req.user.societyId;
    const now = new Date();
    const targetMonth = month ? parseInt(month) : (now.getMonth() + 1);
    const targetYear = year ? parseInt(year) : now.getFullYear();

    // Auto-replicate recurring incomes for target period if not already present
    if (societyId && targetMonth && targetYear) {
      const targetPeriod = targetYear * 12 + targetMonth;
      const recurringIncomes = await Income.findAll({
        where: { societyId, isRecurring: true }
      });

      const processedKeys = new Set();
      for (const rec of recurringIncomes) {
        const recPeriod = rec.year * 12 + rec.month;
        if (recPeriod <= targetPeriod) {
          const key = `${rec.category}_${rec.title}_${rec.amount}`;
          if (!processedKeys.has(key)) {
            processedKeys.add(key);
            const exists = await Income.findOne({
              where: {
                societyId,
                month: targetMonth,
                year: targetYear,
                title: rec.title,
              }
            });
            if (!exists) {
              const receiptNo = `REC-INC-${Date.now().toString().slice(-6)}`;
              await Income.create({
                societyId,
                createdById: rec.createdById,
                title: rec.title,
                amount: rec.amount,
                category: rec.category,
                payerName: rec.payerName,
                month: targetMonth,
                year: targetYear,
                paymentMethod: rec.paymentMethod,
                receiptNo,
                notes: rec.notes,
                isRecurring: true,
              });
            }
          }
        }
      }
    }

    const where = { societyId };

    if (month) where.month = parseInt(month);
    if (year) where.year = parseInt(year);
    if (category) where.category = category.toUpperCase();

    const incomes = await Income.findAll({
      where,
      include: [
        { model: User, as: 'createdBy', attributes: ['id', 'name', 'email'] },
      ],
      order: [['year', 'DESC'], ['month', 'DESC'], ['createdAt', 'DESC']],
    });

    const totalIncome = incomes.reduce((sum, item) => sum + parseFloat(item.amount), 0);

    res.json({
      success: true,
      count: incomes.length,
      totalIncome: parseFloat(totalIncome.toFixed(2)),
      data: incomes,
    });
  } catch (err) {
    console.error('ListIncomes error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PUT /api/admin/incomes/:id ───────────────────────────────────────────────
const updateIncome = async (req, res) => {
  try {
    const income = await Income.findByPk(req.params.id);
    if (!income || income.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Income record not found.' });
    }

    const { title, amount, category, payerName, paymentMethod, notes, isRecurring } = req.body;
    if (title !== undefined) {
      const cleanTitle = String(title).trim();
      if (!cleanTitle) {
        return res.status(400).json({ success: false, message: 'title cannot be empty.' });
      }
      income.title = cleanTitle;
    }
    if (amount !== undefined) {
      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ success: false, message: 'amount must be positive.' });
      }
      income.amount = parsedAmount;
    }
    if (category) income.category = String(category).trim().toUpperCase();
    if (payerName !== undefined) income.payerName = payerName ? String(payerName).trim() : null;
    if (paymentMethod) income.paymentMethod = String(paymentMethod).trim().toUpperCase();
    if (notes !== undefined) income.notes = notes ? String(notes).trim() : null;
    if (isRecurring !== undefined) {
      income.isRecurring = isRecurring === true || isRecurring === 'true' || isRecurring === 1;
    }

    await income.save();
    res.json({ success: true, message: 'Income record updated successfully.', data: income });
  } catch (err) {
    console.error('UpdateIncome error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── DELETE /api/admin/incomes/:id ────────────────────────────────────────────
const deleteIncome = async (req, res) => {
  try {
    const income = await Income.findByPk(req.params.id);
    if (!income || income.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Income record not found.' });
    }

    await income.destroy();
    res.json({ success: true, message: 'Income record deleted successfully.' });
  } catch (err) {
    console.error('DeleteIncome error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { createIncome, listIncomes, updateIncome, deleteIncome };
