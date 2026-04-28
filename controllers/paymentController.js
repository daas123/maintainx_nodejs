const crypto = require('crypto');
const { Payment, MaintenanceBill, User, Flat } = require('../models');
const sequelize = require('../config/db');

// ─── POST /api/payments  (Owner pays a bill) ──────────────────────────────────
const payBill = async (req, res) => {
  try {
    const { billId, method } = req.body;
    const { userId, societyId, flatId } = req.user;

    if (!billId || !method) {
      return res.status(400).json({ success: false, message: 'billId and method are required.' });
    }

    const validMethods = ['UPI', 'CARD', 'CASH', 'NET_BANKING'];
    const m = method.toUpperCase();
    if (!validMethods.includes(m)) {
      return res.status(400).json({ success: false, message: `method must be one of: ${validMethods.join(', ')}` });
    }

    const bill = await MaintenanceBill.findByPk(billId, {
      include: [{ model: Payment, as: 'payment' }],
    });
    if (!bill || bill.societyId !== societyId) {
      return res.status(404).json({ success: false, message: 'Bill not found.' });
    }
    if (bill.flatId !== flatId) {
      return res.status(403).json({ success: false, message: 'This bill does not belong to your flat.' });
    }
    if (bill.status === 'PAID') {
      return res.status(400).json({ success: false, message: 'This bill is already paid.', data: bill.payment });
    }

    const transactionId = `TXN-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

    // Atomic: create payment + mark bill PAID
    const payment = await sequelize.transaction(async (t) => {
      const pay = await Payment.create({
        societyId, userId, billId,
        amount: bill.totalAmount, method: m,
        transactionId, status: 'SUCCESS', paidAt: new Date(),
      }, { transaction: t });
      await bill.update({ status: 'PAID' }, { transaction: t });
      return pay;
    });

    res.status(201).json({
      success: true,
      message: '✅ Payment successful!',
      data: { transactionId, amount: bill.totalAmount, method: m, paidAt: payment.paidAt, billId },
    });
  } catch (err) {
    console.error('PayBill error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/payments/my  (Owner: payment history) ──────────────────────────
const myPayments = async (req, res) => {
  try {
    const payments = await Payment.findAll({
      where: { userId: req.user.userId },
      include: [{
        model: MaintenanceBill, as: 'bill',
        attributes: ['month', 'year', 'totalAmount'],
        include: [{ model: Flat, as: 'flat', attributes: ['flatNumber'] }],
      }],
      order: [['createdAt', 'DESC']],
    });
    res.json({ success: true, count: payments.length, data: payments });
  } catch (err) {
    console.error('MyPayments error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/payments  (Admin: all payments) ────────────────────────────────
const listPayments = async (req, res) => {
  try {
    const where = { societyId: req.user.societyId };
    if (req.query.status) where.status = req.query.status.toUpperCase();
    if (req.query.method) where.method = req.query.method.toUpperCase();

    const payments = await Payment.findAll({
      where,
      include: [
        { model: User, as: 'user', attributes: ['name', 'email', 'phone'] },
        {
          model: MaintenanceBill, as: 'bill',
          attributes: ['month', 'year', 'totalAmount'],
          include: [{ model: Flat, as: 'flat', attributes: ['flatNumber'] }],
        },
      ],
      order: [['createdAt', 'DESC']],
    });

    const totalCollected = payments
      .filter((p) => p.status === 'SUCCESS')
      .reduce((s, p) => s + parseFloat(p.amount), 0);

    res.json({ success: true, count: payments.length, totalCollected, data: payments });
  } catch (err) {
    console.error('ListPayments error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/payments/report  (Admin: flat-wise collection report) ───────────
const getReport = async (req, res) => {
  try {
    const { year, month } = req.query;
    if (!year) return res.status(400).json({ success: false, message: 'year is required.' });

    const where = { societyId: req.user.societyId, year: parseInt(year) };
    if (month) where.month = parseInt(month);

    const bills = await MaintenanceBill.findAll({
      where,
      include: [
        {
          model: Flat, as: 'flat', attributes: ['flatNumber', 'floor'],
          include: [{ model: User, as: 'owner', attributes: ['name', 'email'] }],
        },
        { model: Payment, as: 'payment', attributes: ['amount', 'method', 'paidAt', 'transactionId'] },
      ],
      order: [['month', 'ASC'], [{ model: Flat, as: 'flat' }, 'flatNumber', 'ASC']],
    });

    const data = bills.map((b) => b.toJSON());
    const report = {
      period: { year: parseInt(year), month: month ? parseInt(month) : 'All' },
      summary: {
        totalBills: data.length,
        totalBilledAmount: data.reduce((s, b) => s + parseFloat(b.totalAmount), 0),
        totalCollected: data.filter((b) => b.status === 'PAID').reduce((s, b) => s + parseFloat(b.totalAmount), 0),
        pendingAmount: data.filter((b) => b.status !== 'PAID').reduce((s, b) => s + parseFloat(b.totalAmount), 0),
        paidCount: data.filter((b) => b.status === 'PAID').length,
        pendingCount: data.filter((b) => b.status === 'PENDING').length,
        overdueCount: data.filter((b) => b.status === 'OVERDUE').length,
      },
      flatWise: data.map((b) => ({
        flatNumber: b.flat?.flatNumber, floor: b.flat?.floor, owner: b.flat?.owner,
        month: b.month, year: b.year,
        amount: parseFloat(b.totalAmount), status: b.status, payment: b.payment,
      })),
    };

    res.json({ success: true, data: report });
  } catch (err) {
    console.error('GetReport error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { payBill, myPayments, listPayments, getReport };
