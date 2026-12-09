const crypto = require('crypto');
const { Op } = require('sequelize');
const { Payment, MaintenanceBill, User, Flat } = require('../models');
const sequelize = require('../config/db');
const { generateStatutoryBreakdown, numberToWords } = require('./billController');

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

// ─── GET /api/payments/my  (Owner: payment history & dues overview) ──────────
const myPayments = async (req, res) => {
  try {
    const { userId, flatId } = req.user;
    if (!flatId) {
      return res.json({
        success: true,
        metadata: {
          outstandingBalance: "₹0",
          dueDateBadge: "No Dues",
          hasArrears: false,
          arrearsDetail: null,
          dueDate: null,
          dueInDaysText: "No Outstanding Dues"
        },
        availableYears: [new Date().getFullYear()],
        pagination: { totalItems: 0, currentPage: 1, totalPages: 0, limit: 12 },
        data: []
      });
    }

    // 1. Dynamic Dues Header calculations (match image)
    const pendingBills = await MaintenanceBill.findAll({
      where: { flatId, status: { [Op.in]: ['PENDING', 'OVERDUE'] } },
      order: [['dueDate', 'ASC']],
    });

    let totalDues = 0.00;
    let dueDateBadge = 'No Dues';
    let hasArrears = false;
    let arrearsDetail = null;
    let latestDueDate = null;
    let dueInDaysText = 'No Outstanding Dues';

    if (pendingBills.length > 0) {
      totalDues = pendingBills.reduce((sum, b) => sum + parseFloat(b.totalAmount), 0);
      latestDueDate = pendingBills[0].dueDate;

      // Calculate due badge remaining days
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const billDue = new Date(latestDueDate);
      billDue.setHours(0, 0, 0, 0);

      const diffTime = billDue - today;
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (diffDays < 0) {
        dueDateBadge = `Overdue by ${Math.abs(diffDays)} days`;
        dueInDaysText = `Overdue by ${Math.abs(diffDays)} days`;
      } else if (diffDays === 0) {
        dueDateBadge = 'Due Today';
        dueInDaysText = 'Due Today';
      } else {
        dueDateBadge = `Due in ${diffDays} days`;
        dueInDaysText = `Due in ${diffDays} days`;
      }

      // Calculate arrears (any pending bill that is past its due date or marked overdue)
      const overdueBills = pendingBills.filter(b => b.status === 'OVERDUE' || new Date(b.dueDate) < today);
      if (overdueBills.length > 0) {
        hasArrears = true;
        const overdueSum = overdueBills.reduce((sum, b) => sum + parseFloat(b.totalAmount), 0);
        
        // Sep 2023 range formatting
        const monthNamesList = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const months = overdueBills.map(b => `${monthNamesList[b.month - 1]} ${b.year}`);
        const arrearsMonthRange = months.length > 1 ? `${months[0]} - ${months[months.length - 1]}` : months[0];
        
        arrearsDetail = `Includes ₹${overdueSum.toLocaleString('en-IN')} outstanding arrears from ${arrearsMonthRange}.`;
      }
    }

    // 2. Fetch all flat bill IDs to query payments against this flat
    const flatBills = await MaintenanceBill.findAll({
      where: { flatId },
      attributes: ['id', 'year']
    });
    const billIds = flatBills.map(b => b.id);

    // 3. Get unique availableYears for dynamically rendering search filter button pills
    const yearsSet = new Set(flatBills.map(b => b.year));
    const availableYears = Array.from(yearsSet).sort((a, b) => b - a);
    if (availableYears.length === 0) {
      availableYears.push(new Date().getFullYear());
    }

    // 4. Construct payment query conditions
    const whereClause = {
      billId: { [Op.in]: billIds },
      status: 'SUCCESS'
    };

    // Filter by year if specified
    if (req.query.year) {
      whereClause['$bill.year$'] = parseInt(req.query.year);
    }

    // Filter by case-insensitive search if specified
    if (req.query.search) {
      const searchVal = req.query.search.trim();
      const monthNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
      const monthShorts = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      
      let searchedMonthInts = [];
      const searchLower = searchVal.toLowerCase();
      
      monthNames.forEach((m, idx) => {
        if (m.includes(searchLower) || monthShorts[idx].includes(searchLower)) {
          searchedMonthInts.push(idx + 1);
        }
      });

      const orConditions = [
        { transactionId: { [Op.iLike]: `%${searchVal}%` } },
        sequelize.where(sequelize.cast(sequelize.col('Payment.method'), 'text'), { [Op.iLike]: `%${searchVal}%` })
      ];

      // numeric check
      const numericVal = parseFloat(searchVal.replace('₹', '').replace(',', '').trim());
      if (!isNaN(numericVal)) {
        orConditions.push({ amount: numericVal });
      }

      if (searchedMonthInts.length > 0) {
        orConditions.push({
          '$bill.month$': { [Op.in]: searchedMonthInts }
        });
      }

      whereClause[Op.or] = orConditions;
    }

    // Pagination controls
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 100;
    const offset = (page - 1) * limit;

    const { count, rows } = await Payment.findAndCountAll({
      where: whereClause,
      include: [{
        model: MaintenanceBill,
        as: 'bill',
        attributes: [
          'id', 'month', 'year', 'billNo', 'billDate', 'dueDate', 'baseAmount', 'breakdown', 'lateFee',
          'fineAmount', 'fineReason', 'deductionAmount', 'deductionReason', 'totalAmount'
        ],
        include: [{ model: Flat, as: 'flat', attributes: ['flatNumber'] }]
      }],
      order: [['paidAt', 'DESC']],
      limit,
      offset
    });

    const formattedPayments = rows.map(p => {
      const fullMonthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const billMonth = p.bill ? fullMonthNames[p.bill.month - 1] + " " + p.bill.year : 'Unknown Month';
      
      const paidDate = p.paidAt ? new Date(p.paidAt).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }) : '';
      const baseVal = p.bill ? parseFloat(p.bill.baseAmount || 0) : parseFloat(p.amount);
      const totalVal = p.bill ? parseFloat(p.bill.totalAmount || p.amount) : parseFloat(p.amount);
      
      return {
        id: p.id,
        month: billMonth,
        billNo: p.bill?.billNo || `${p.bill?.month || 1}/${p.bill?.year || 2026}`,
        billDate: p.bill?.billDate ? p.bill.billDate.toISOString().split('T')[0] : '',
        amount: `₹${parseFloat(p.amount).toLocaleString('en-IN')}`,
        paidDate: `Paid ${paidDate}`,
        method: p.method,
        transactionId: p.transactionId,
        receiptNo: `REC-PAY-${p.transactionId ? p.transactionId.replace('TXN-', '') : p.id.slice(0, 6)}`,
        baseAmount: baseVal,
        breakdown: p.bill?.breakdown && p.bill.breakdown.length > 0
          ? p.bill.breakdown
          : generateStatutoryBreakdown(baseVal),
        lateFee: p.bill ? parseFloat(p.bill.lateFee || 0) : 0,
        fineAmount: p.bill ? parseFloat(p.bill.fineAmount || 0) : 0,
        fineReason: p.bill ? p.bill.fineReason || '' : '',
        deductionAmount: p.bill ? parseFloat(p.bill.deductionAmount || 0) : 0,
        deductionReason: p.bill ? p.bill.deductionReason || '' : '',
        amountInWords: numberToWords(totalVal),
      };
    });

    res.json({
      success: true,
      metadata: {
        outstandingBalance: `₹${totalDues.toLocaleString('en-IN')}`,
        dueDateBadge,
        hasArrears,
        arrearsDetail,
        dueDate: latestDueDate ? latestDueDate.toISOString().split('T')[0] : null,
        dueInDaysText
      },
      availableYears,
      pagination: {
        totalItems: count,
        currentPage: page,
        totalPages: Math.ceil(count / limit),
        limit
      },
      data: formattedPayments
    });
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
