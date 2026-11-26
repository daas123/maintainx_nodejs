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
    const where = { societyId: req.user.societyId };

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

module.exports = { createIncome, listIncomes, deleteIncome };
