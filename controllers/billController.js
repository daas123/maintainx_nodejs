const { fn, col } = require('sequelize');
const { MaintenanceBill, Flat, User, Expense, Payment } = require('../models');

// ─── POST /api/bills/generate ─────────────────────────────────────────────────
const generateBills = async (req, res) => {
  try {
    const { month, year, dueDayOfMonth = 10, lateFeeAmount = 0, overrideAmount } = req.body;
    const societyId = req.user.societyId;

    if (!month || !year) {
      return res.status(400).json({ success: false, message: 'month and year are required.' });
    }
    const m = parseInt(month), y = parseInt(year);
    if (m < 1 || m > 12) return res.status(400).json({ success: false, message: 'month must be 1–12.' });

    const flats = await Flat.findAll({ where: { societyId, isActive: true } });
    if (!flats.length) {
      return res.status(400).json({ success: false, message: 'No active flats found. Add flats first.' });
    }

    let baseAmount;
    if (overrideAmount !== undefined) {
      baseAmount = parseFloat(overrideAmount);
    } else {
      const aggregate = await Expense.findOne({
        where: { societyId, month: m, year: y },
        attributes: [[fn('SUM', col('amount')), 'total']],
        raw: true,
      });
      const totalExpenses = parseFloat(aggregate?.total || 0);
      if (!totalExpenses) {
        return res.status(400).json({
          success: false,
          message: `No expenses found for ${m}/${y}. Add expenses first or supply overrideAmount.`,
        });
      }
      baseAmount = parseFloat((totalExpenses / flats.length).toFixed(2));
    }

    const lateFee = parseFloat(lateFeeAmount);
    const totalAmount = parseFloat((baseAmount + lateFee).toFixed(2));
    const dueDate = new Date(y, m - 1, parseInt(dueDayOfMonth));

    let created = 0, skipped = 0;

    for (const flat of flats) {
      const exists = await MaintenanceBill.findOne({ where: { flatId: flat.id, month: m, year: y } });
      if (exists) { skipped++; continue; }
      await MaintenanceBill.create({
        societyId, flatId: flat.id, month: m, year: y,
        baseAmount, lateFee, totalAmount, dueDate, status: 'PENDING',
      });
      created++;
    }

    res.status(201).json({
      success: true,
      message: `Bills generated: ${created} created, ${skipped} already existed.`,
      data: { month: m, year: y, baseAmount, lateFee, totalAmount, dueDate, created, skipped },
    });
  } catch (err) {
    console.error('GenerateBills error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/bills  (Admin: all bills) ──────────────────────────────────────
const listBills = async (req, res) => {
  try {
    const { month, year, status, flatId } = req.query;
    const where = { societyId: req.user.societyId };
    if (month) where.month = parseInt(month);
    if (year) where.year = parseInt(year);
    if (status) where.status = status.toUpperCase();
    if (flatId) where.flatId = flatId;

    const bills = await MaintenanceBill.findAll({
      where,
      include: [
        {
          model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing'],
          include: [{ model: User, as: 'owner', attributes: ['name', 'email', 'phone'] }],
        },
        { model: Payment, as: 'payment', attributes: ['id', 'amount', 'method', 'paidAt', 'status'] },
      ],
      order: [['year', 'DESC'], ['month', 'DESC'], [{ model: Flat, as: 'flat' }, 'flatNumber', 'ASC']],
    });

    const data = bills.map((b) => b.toJSON());
    const summary = {
      total: data.length,
      paid: data.filter((b) => b.status === 'PAID').length,
      pending: data.filter((b) => b.status === 'PENDING').length,
      overdue: data.filter((b) => b.status === 'OVERDUE').length,
      totalBilledAmount: data.reduce((s, b) => s + parseFloat(b.totalAmount), 0),
      collectedAmount: data.filter((b) => b.status === 'PAID').reduce((s, b) => s + parseFloat(b.totalAmount), 0),
    };

    res.json({ success: true, summary, data });
  } catch (err) {
    console.error('ListBills error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/bills/my  (Owner: own flat's bills) ────────────────────────────
const myBills = async (req, res) => {
  try {
    const { flatId } = req.user;
    if (!flatId) return res.status(400).json({ success: false, message: 'No flat assigned to your account.' });

    const where = { flatId };
    if (req.query.month) where.month = parseInt(req.query.month);
    if (req.query.year) where.year = parseInt(req.query.year);
    if (req.query.status) where.status = req.query.status.toUpperCase();

    const bills = await MaintenanceBill.findAll({
      where,
      include: [{
        model: Payment, as: 'payment',
        attributes: ['id', 'amount', 'method', 'paidAt', 'status', 'transactionId'],
      }],
      order: [['year', 'DESC'], ['month', 'DESC']],
    });

    const data = bills.map((b) => b.toJSON());
    const totalDue = data.filter((b) => b.status !== 'PAID').reduce((s, b) => s + parseFloat(b.totalAmount), 0);
    const totalPaid = data.filter((b) => b.status === 'PAID').reduce((s, b) => s + parseFloat(b.totalAmount), 0);

    res.json({ success: true, count: data.length, totalDue, totalPaid, data });
  } catch (err) {
    console.error('MyBills error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/bills/:id ───────────────────────────────────────────────────────
const getBill = async (req, res) => {
  try {
    const bill = await MaintenanceBill.findByPk(req.params.id, {
      include: [
        {
          model: Flat, as: 'flat',
          include: [{ model: User, as: 'owner', attributes: ['name', 'email', 'phone'] }],
        },
        { model: Payment, as: 'payment' },
      ],
    });

    if (!bill || bill.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Bill not found.' });
    }
    if (req.user.role === 'OWNER' && bill.flatId !== req.user.flatId) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    res.json({ success: true, data: bill });
  } catch (err) {
    console.error('GetBill error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PATCH /api/bills/:id/status  (Admin override) ───────────────────────────
const updateBillStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const validStatuses = ['PENDING', 'PAID', 'OVERDUE'];
    if (!status || !validStatuses.includes(status.toUpperCase())) {
      return res.status(400).json({ success: false, message: `status must be one of: ${validStatuses.join(', ')}` });
    }

    const bill = await MaintenanceBill.findByPk(req.params.id);
    if (!bill || bill.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Bill not found.' });
    }
    await bill.update({ status: status.toUpperCase() });
    res.json({ success: true, message: 'Bill status updated.', data: bill });
  } catch (err) {
    console.error('UpdateBillStatus error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PATCH /api/bills/:id/adjust (Admin imposes fine or applies deduction) ────
const adjustBill = async (req, res) => {
  try {
    const { fineAmount, fineReason, deductionAmount, deductionReason, lateFee, baseAmount } = req.body;
    const bill = await MaintenanceBill.findByPk(req.params.id, {
      include: [
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing'] },
      ],
    });

    if (!bill || bill.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Bill not found.' });
    }
    if (bill.status === 'PAID') {
      return res.status(400).json({ success: false, message: 'Cannot adjust a bill that is already paid.' });
    }

    const currentBase = baseAmount !== undefined ? parseFloat(baseAmount) : parseFloat(bill.baseAmount);
    const currentFine = fineAmount !== undefined ? parseFloat(fineAmount) : parseFloat(bill.fineAmount || 0);
    const currentDeduction = deductionAmount !== undefined ? parseFloat(deductionAmount) : parseFloat(bill.deductionAmount || 0);
    const currentLateFee = lateFee !== undefined ? parseFloat(lateFee) : parseFloat(bill.lateFee || 0);

    const calculatedTotal = parseFloat((currentBase + currentLateFee + currentFine - currentDeduction).toFixed(2));
    const totalAmount = Math.max(0, calculatedTotal);

    await bill.update({
      baseAmount: currentBase,
      fineAmount: currentFine,
      fineReason: fineReason !== undefined ? fineReason : bill.fineReason,
      deductionAmount: currentDeduction,
      deductionReason: deductionReason !== undefined ? deductionReason : bill.deductionReason,
      lateFee: currentLateFee,
      totalAmount,
    });

    res.json({
      success: true,
      message: 'Bill adjusted successfully with itemized columns.',
      data: bill,
    });
  } catch (err) {
    console.error('AdjustBill error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { generateBills, listBills, myBills, getBill, updateBillStatus, adjustBill };
