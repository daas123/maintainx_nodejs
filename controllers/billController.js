const { fn, col } = require('sequelize');
const { MaintenanceBill, Flat, User, UserFlat, Expense, Payment, Society } = require('../models');

// Helper: convert number to words (Indian Currency formatting)
const numberToWords = (num) => {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const n = Math.floor(Math.abs(num));
  if (n === 0) return 'Rs. Zero Only';

  const inWords = (val) => {
    let str = '';
    if (val >= 10000000) {
      str += inWords(Math.floor(val / 10000000)) + ' Crore ';
      val %= 10000000;
    }
    if (val >= 100000) {
      str += inWords(Math.floor(val / 100000)) + ' Lakh ';
      val %= 100000;
    }
    if (val >= 1000) {
      str += inWords(Math.floor(val / 1000)) + ' Thousand ';
      val %= 1000;
    }
    if (val >= 100) {
      str += inWords(Math.floor(val / 100)) + ' Hundred ';
      val %= 100;
    }
    if (val > 0) {
      if (val < 20) str += a[val];
      else str += b[Math.floor(val / 10)] + (val % 10 ? ' ' + a[val % 10] : '');
    }
    return str.trim();
  };

  return `Rs. ${inWords(n)} Only`;
};

// Helper: Statutory Model Co-op Society Maintenance Breakout (Maharashtra / National Co-op Standard)
const generateStatutoryBreakdown = (baseAmount) => {
  const base = parseFloat(baseAmount) || 0;
  // Standard statutory split of Base Maintenance:
  // 1. Maintenance Charges (Service: Cleaning, Electricity, Water, Security) ~60%
  // 2. Sinking Fund ~5%
  // 3. Repairs & Maintenance Fund ~15%
  // 4. Two Wheeler Parking ~5%
  // 5. Four Wheeler Parking ~15%
  const maintenanceCharges = Math.round(base * 0.60);
  const sinkingFund = Math.round(base * 0.05);
  const repairsFund = Math.round(base * 0.15);
  const twoWheeler = Math.round(base * 0.05);
  const fourWheeler = base - (maintenanceCharges + sinkingFund + repairsFund + twoWheeler);

  return [
    { sr: 1, particulars: 'MAINTENANCE CHARGES (Electricity, Water, Cleaning, Security)', amount: maintenanceCharges, category: 'MAINTENANCE' },
    { sr: 2, particulars: 'SINKING FUND', amount: sinkingFund, category: 'SINKING_FUND' },
    { sr: 3, particulars: 'REPAIRS & MAINTENANCE FUND', amount: repairsFund, category: 'REPAIRS' },
    { sr: 4, particulars: 'TWO WHEELER PARKING CHARGES', amount: twoWheeler, category: 'PARKING_2W' },
    { sr: 5, particulars: 'FOUR WHEELER PARKING CHARGES', amount: fourWheeler, category: 'PARKING_4W' },
  ];
};

const ensureBreakdownWithFine = (breakdown, baseAmount, fineAmount, fineReason) => {
  let list = (breakdown && breakdown.length) ? [...breakdown] : generateStatutoryBreakdown(baseAmount);
  list = list.filter(item => !item.particulars.startsWith('PENALTY / FINE') && !item.particulars.startsWith('FINE:'));
  if (fineAmount && parseFloat(fineAmount) > 0) {
    list.push({
      sr: list.length + 1,
      particulars: `PENALTY / FINE: ${fineReason || 'Society Rules Violation'}`,
      amount: parseFloat(fineAmount),
      category: 'PENALTY',
    });
  }
  return list;
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const getCalendarMonthYear = (dateInput = new Date()) => {
  const d = new Date(dateInput);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: 'numeric',
    }).formatToParts(d);
    const month = parseInt(parts.find((p) => p.type === 'month')?.value || (d.getMonth() + 1), 10);
    const year = parseInt(parts.find((p) => p.type === 'year')?.value || d.getFullYear(), 10);
    return { month, year };
  } catch (_) {
    return { month: d.getMonth() + 1, year: d.getFullYear() };
  }
};

const indexToMonthYear = (idx) => ({
  month: ((idx - 1) % 12) + 1,
  year: Math.floor((idx - 1) / 12),
});

const resolveSequentialBillingState = ({ minIndex, maxBillableIndex, generatedRows = [] }) => {
  const generatedIndices = new Set();
  let latestGeneratedIndex = null;

  for (const row of generatedRows) {
    const m = parseInt(row.month, 10);
    const y = parseInt(row.year, 10);
    if (!m || !y) continue;
    const idx = y * 12 + m;
    generatedIndices.add(idx);
    if (latestGeneratedIndex === null || idx > latestGeneratedIndex) {
      latestGeneratedIndex = idx;
    }
  }

  const expectedNextIndex = generatedIndices.size > 0
    ? Math.max(minIndex, latestGeneratedIndex + 1)
    : minIndex;

  const nextBillable = expectedNextIndex <= maxBillableIndex
    ? indexToMonthYear(expectedNextIndex)
    : null;

  return { generatedIndices, latestGeneratedIndex, expectedNextIndex, nextBillable };
};

const resolveBillingWindow = async ({ societyId, userId }) => {
  const [society, adminUser] = await Promise.all([
    Society.findByPk(societyId, { attributes: ['id', 'createdAt', 'defaultMaintenanceAmount'] }),
    userId ? User.findByPk(userId, { attributes: ['id', 'createdAt', 'role'] }) : Promise.resolve(null),
  ]);

  let regDate = adminUser?.createdAt || society?.createdAt || new Date();
  if (society?.createdAt && new Date(society.createdAt) > new Date(regDate)) {
    regDate = society.createdAt;
  }

  const reg = getCalendarMonthYear(regDate);
  const current = getCalendarMonthYear(new Date());

  // Bills can only be generated up to the latest COMPLETED month (e.g. in Dec -> Nov; in Jan -> Dec)
  const maxBillableMonth = current.month === 1 ? 12 : current.month - 1;
  const maxBillableYear = current.month === 1 ? current.year - 1 : current.year;

  const minIndex = reg.year * 12 + reg.month;
  const curIndex = current.year * 12 + current.month;
  const min = minIndex > curIndex ? current : reg;

  return {
    minMonth: min.month,
    minYear: min.year,
    currentMonth: current.month,
    currentYear: current.year,
    maxBillableMonth,
    maxBillableYear,
    defaultMaintenanceAmount: parseFloat(society?.defaultMaintenanceAmount) || 2500,
  };
};

const generateBillsForSociety = async ({
  societyId,
  userId,
  month,
  year,
  dueDayOfMonth = 25,
  lateFeeAmount = 0,
  overrideAmount,
  customBreakdown,
}) => {
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);
  if (!m || !y) {
    const err = new Error('month and year are required.');
    err.statusCode = 400;
    throw err;
  }
  if (m < 1 || m > 12) {
    const err = new Error('month must be 1–12.');
    err.statusCode = 400;
    throw err;
  }

  const window = await resolveBillingWindow({ societyId, userId });
  const targetIndex = y * 12 + m;
  const minIndex = window.minYear * 12 + window.minMonth;
  const curIndex = window.currentYear * 12 + window.currentMonth;
  const maxBillableIndex = window.maxBillableYear * 12 + window.maxBillableMonth;

  if (targetIndex < minIndex) {
    const err = new Error(
      `Bills can only be generated from ${MONTH_NAMES[window.minMonth - 1]} ${window.minYear} (registration month) onwards.`
    );
    err.statusCode = 400;
    throw err;
  }

  if (targetIndex > maxBillableIndex) {
    const nextAllowed = indexToMonthYear(targetIndex + 1);
    const err = new Error(
      targetIndex === curIndex
        ? `Bills for the current month (${MONTH_NAMES[m - 1]} ${y}) can only be generated after the month ends (from ${MONTH_NAMES[nextAllowed.month - 1]} ${nextAllowed.year} onwards).`
        : `Cannot generate bills for future month ${MONTH_NAMES[m - 1]} ${y}.`
    );
    err.statusCode = 400;
    throw err;
  }

  const existingCount = await MaintenanceBill.count({ where: { societyId, month: m, year: y } });
  if (existingCount > 0) {
    const err = new Error(
      `Bills for ${MONTH_NAMES[m - 1]} ${y} have already been generated. You cannot generate them again.`
    );
    err.statusCode = 409;
    throw err;
  }

  // Strict chronological ordering (e.g. Nov -> Dec -> Jan)
  const existingPeriodRows = await MaintenanceBill.findAll({
    where: { societyId },
    attributes: ['month', 'year'],
    raw: true,
  });
  const seqState = resolveSequentialBillingState({
    minIndex,
    maxBillableIndex,
    generatedRows: existingPeriodRows,
  });

  if (targetIndex !== seqState.expectedNextIndex) {
    const exp = indexToMonthYear(seqState.expectedNextIndex);
    const err = new Error(
      `Billing must be generated in chronological order. Please generate ${MONTH_NAMES[exp.month - 1]} ${exp.year} bills first before ${MONTH_NAMES[m - 1]} ${y}.`
    );
    err.statusCode = 400;
    throw err;
  }

  const flats = await Flat.findAll({ where: { societyId, isActive: true } });
  if (!flats.length) {
    const err = new Error('No active flats found. Add flats first.');
    err.statusCode = 400;
    throw err;
  }

  let baseAmount;
  if (overrideAmount !== undefined && overrideAmount !== null && overrideAmount !== '') {
    baseAmount = parseFloat(overrideAmount);
  } else {
    const aggregate = await Expense.findOne({
      where: { societyId, month: m, year: y },
      attributes: [[fn('SUM', col('amount')), 'total']],
      raw: true,
    });
    const totalExpenses = parseFloat(aggregate?.total || 0);
    if (!totalExpenses) {
      const err = new Error(`No expenses found for ${m}/${y}. Add expenses first or supply overrideAmount.`);
      err.statusCode = 400;
      throw err;
    }
    baseAmount = parseFloat((totalExpenses / flats.length).toFixed(2));
  }

  const lateFee = parseFloat(lateFeeAmount || 0);
  const totalAmount = parseFloat((baseAmount + lateFee).toFixed(2));
  const billDate = new Date(y, m - 1, 1);
  const dueDate = new Date(y, m - 1, parseInt(dueDayOfMonth || 25, 10));

  const billBreakdown = (customBreakdown && Array.isArray(customBreakdown) && customBreakdown.length > 0)
    ? customBreakdown
    : generateStatutoryBreakdown(baseAmount);

  let created = 0, skipped = 0;

  for (let i = 0; i < flats.length; i++) {
    const flat = flats[i];
    const exists = await MaintenanceBill.findOne({ where: { flatId: flat.id, month: m, year: y } });
    if (exists) { skipped++; continue; }

    const fyStart = y.toString().slice(-2);
    const fyEnd = (y + 1).toString().slice(-2);
    const billNo = `${100 + i + 1}\\${fyStart}-${fyEnd}`;

    let flatBase = baseAmount;
    let flatStatus = 'PENDING';
    let flatBreakdown = billBreakdown;

    if (flat.isMaintenanceExempt) {
      flatBase = 0;
      flatStatus = 'PAID';
      flatBreakdown = [{ particulars: 'Exempted Maintenance', head: 'Exempted Maintenance', amount: 0, description: flat.maintenanceNotes || 'Unit Maintenance Exemption' }];
    } else if (flat.maintenanceAmount !== null && flat.maintenanceAmount !== undefined) {
      flatBase = parseFloat(flat.maintenanceAmount);
      flatBreakdown = generateStatutoryBreakdown(flatBase);
    }

    const flatTotal = parseFloat((flatBase + lateFee).toFixed(2));

    await MaintenanceBill.create({
      societyId,
      flatId: flat.id,
      month: m,
      year: y,
      billNo,
      billDate,
      dueDate,
      baseAmount: flatBase,
      breakdown: flatBreakdown,
      lateFee,
      fineAmount: 0,
      fineReason: null,
      deductionAmount: 0,
      deductionReason: null,
      totalAmount: flatTotal,
      status: flatStatus,
    });
    created++;
  }

  return {
    month: m,
    year: y,
    baseAmount,
    breakdown: billBreakdown,
    lateFee,
    totalAmount,
    dueDate,
    created,
    skipped,
  };
};

// ─── POST /api/bills/generate ─────────────────────────────────────────────────
const generateBills = async (req, res) => {
  try {
    const { month, year, dueDayOfMonth = 25, lateFeeAmount = 0, overrideAmount, breakdown: customBreakdown } = req.body;
    const societyId = req.user.societyId;
    const resolvedOverride = overrideAmount !== undefined ? overrideAmount : req.body.amount;

    const data = await generateBillsForSociety({
      societyId,
      userId: req.user.userId,
      month,
      year,
      dueDayOfMonth,
      lateFeeAmount,
      overrideAmount: resolvedOverride,
      customBreakdown,
    });

    res.status(201).json({
      success: true,
      message: `Bills generated: ${data.created} created, ${data.skipped} already existed.`,
      data,
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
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

    const rawBills = await MaintenanceBill.findAll({
      where,
      include: [
        {
          model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'ownerName', 'ownerPhone'],
          include: [
            { model: User, as: 'owner', attributes: ['name', 'email', 'phone'] },
            {
              model: UserFlat,
              as: 'flatUsers',
              where: { status: 'APPROVED' },
              required: false,
              include: [{ model: User, as: 'user', attributes: ['name', 'email', 'phone'] }],
            },
          ],
        },
        { model: Payment, as: 'payment', attributes: ['id', 'amount', 'method', 'paidAt', 'status'] },
      ],
      order: [['year', 'DESC'], ['month', 'DESC'], [{ model: Flat, as: 'flat' }, 'flatNumber', 'ASC']],
    });

    // Strictly ensure only ONE collection entry per flat for this billing cycle
    const seenFlatCycles = new Set();
    const bills = [];
    for (const b of rawBills) {
      const key = `${b.flatId}-${b.month}-${b.year}`;
      if (!seenFlatCycles.has(key)) {
        seenFlatCycles.add(key);
        bills.push(b);
      }
    }

    const data = bills.map((b) => {
      const json = b.toJSON();
      if (json.flat && !json.flat.owner) {
        const primaryUf = (json.flat.flatUsers || []).find((u) => u.isPrimaryOwner || u.role === 'OWNER') ||
          (json.flat.flatUsers || [])[0];
        if (primaryUf?.user) {
          json.flat.owner = {
            name: primaryUf.user.name,
            email: primaryUf.user.email,
            phone: primaryUf.user.phone,
          };
        } else if (json.flat.ownerName || json.flat.ownerPhone) {
          json.flat.owner = {
            name: json.flat.ownerName || 'Resident',
            email: '',
            phone: json.flat.ownerPhone || '',
          };
        }
      }
      if (json.flat) {
        delete json.flat.flatUsers;
      }
      json.breakdown = ensureBreakdownWithFine(json.breakdown, json.baseAmount, json.fineAmount, json.fineReason);
      json.amountInWords = numberToWords(json.totalAmount);
      json.amount = parseFloat(json.totalAmount);
      return json;
    });

    const summary = {
      total: data.length,
      paid: data.filter((b) => b.status === 'PAID').length,
      pending: data.filter((b) => b.status === 'PENDING').length,
      overdue: data.filter((b) => b.status === 'OVERDUE').length,
      totalBilledAmount: data.reduce((s, b) => s + parseFloat(b.totalAmount), 0),
      collectedAmount: data.filter((b) => b.status === 'PAID').reduce((s, b) => s + parseFloat(b.totalAmount), 0),
    };

    const window = await resolveBillingWindow({
      societyId: req.user.societyId,
      userId: req.user.userId,
    });

    const hasQueryFilters = Boolean(month || year || status || flatId);
    const monthRows = hasQueryFilters
      ? await MaintenanceBill.findAll({
          where: { societyId: req.user.societyId },
          attributes: ['month', 'year'],
          raw: true,
        })
      : bills;

    const generatedMonthKeys = new Set();
    const generatedMonths = [];
    for (const row of monthRows) {
      const m = parseInt(row.month, 10);
      const y = parseInt(row.year, 10);
      if (!m || !y) continue;
      const key = `${y}-${m}`;
      if (!generatedMonthKeys.has(key)) {
        generatedMonthKeys.add(key);
        generatedMonths.push({ month: m, year: y });
      }
    }
    generatedMonths.sort((a, b) => (b.year * 12 + b.month) - (a.year * 12 + a.month));

    const seqState = resolveSequentialBillingState({
      minIndex: window.minYear * 12 + window.minMonth,
      maxBillableIndex: window.maxBillableYear * 12 + window.maxBillableMonth,
      generatedRows: monthRows,
    });

    const billingMeta = {
      registrationMonth: window.minMonth,
      registrationYear: window.minYear,
      currentMonth: window.currentMonth,
      currentYear: window.currentYear,
      maxBillableMonth: window.maxBillableMonth,
      maxBillableYear: window.maxBillableYear,
      nextBillableMonth: seqState.nextBillable ? seqState.nextBillable.month : null,
      nextBillableYear: seqState.nextBillable ? seqState.nextBillable.year : null,
      defaultMaintenanceAmount: window.defaultMaintenanceAmount,
      generatedMonths,
    };

    res.json({ success: true, summary, billingMeta, data });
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

    const data = bills.map((b) => {
      const json = b.toJSON();
      if (json.flat && !json.flat.owner) {
        const primaryUf = (json.flat.flatUsers || []).find((u) => u.isPrimaryOwner || u.role === 'OWNER') ||
          (json.flat.flatUsers || [])[0];
        if (primaryUf?.user) {
          json.flat.owner = {
            name: primaryUf.user.name,
            email: primaryUf.user.email,
            phone: primaryUf.user.phone,
          };
        } else if (json.flat.ownerName || json.flat.ownerPhone) {
          json.flat.owner = {
            name: json.flat.ownerName || 'Resident',
            email: '',
            phone: json.flat.ownerPhone || '',
          };
        }
      }
      if (json.flat) {
        delete json.flat.flatUsers;
      }
      json.breakdown = ensureBreakdownWithFine(json.breakdown, json.baseAmount, json.fineAmount, json.fineReason);
      json.amountInWords = numberToWords(json.totalAmount);
      json.amount = parseFloat(json.totalAmount);
      return json;
    });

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
    const dbUser = req.user?.userId ? await User.findByPk(req.user.userId, { attributes: ['id', 'role'] }) : null;
    const callerRole = dbUser?.role || req.user.role;
    if (callerRole !== 'ADMIN' && callerRole !== 'SUPER_ADMIN' && bill.flatId !== req.user.flatId) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const data = bill.toJSON();
    data.breakdown = ensureBreakdownWithFine(data.breakdown, data.baseAmount, data.fineAmount, data.fineReason);
    data.amountInWords = numberToWords(data.totalAmount);
    data.amount = parseFloat(data.totalAmount);

    res.json({ success: true, data });
  } catch (err) {
    console.error('GetBill error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PATCH /api/bills/:id/status  (Admin override) ───────────────────────────
const updateBillStatus = async (req, res) => {
  try {
    const { status, reason, changedBy, changedByPhone, fromAccount } = req.body;
    const validStatuses = ['PENDING', 'PAID', 'OVERDUE'];
    if (!status || !validStatuses.includes(status.toUpperCase())) {
      return res.status(400).json({ success: false, message: `status must be one of: ${validStatuses.join(', ')}` });
    }

    const bill = await MaintenanceBill.findByPk(req.params.id);
    if (!bill || bill.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Bill not found.' });
    }

    const prevStatus = bill.status;
    const history = Array.isArray(bill.statusHistory) ? [...bill.statusHistory] : [];
    const logEntry = {
      id: Date.now().toString(),
      previousStatus: prevStatus,
      newStatus: status.toUpperCase(),
      reason: reason || 'Manual Admin Override',
      changedBy: changedBy || req.user.name || 'Admin',
      changedByPhone: changedByPhone || req.user.phone || '',
      fromAccount: fromAccount || `${req.user.name || 'Admin'} (${req.user.phone || req.user.role || 'Admin'})`,
      timestamp: new Date().toISOString(),
    };
    history.unshift(logEntry);

    await bill.update({
      status: status.toUpperCase(),
      statusHistory: history,
    });
    res.json({ success: true, message: 'Bill status updated with audit log.', data: bill });
  } catch (err) {
    console.error('UpdateBillStatus error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PATCH /api/bills/:id/adjust (Admin imposes fine or applies deduction) ────
const adjustBill = async (req, res) => {
  try {
    const fineAmount = req.body.fineAmount !== undefined ? req.body.fineAmount : req.body.fine;
    const fineReason = req.body.fineReason !== undefined ? req.body.fineReason : req.body.reason;
    const deductionAmount = req.body.deductionAmount !== undefined ? req.body.deductionAmount : req.body.deduction;
    const deductionReason = req.body.deductionReason !== undefined ? req.body.deductionReason : req.body.deductionNote;
    const baseAmount = req.body.baseAmount !== undefined ? req.body.baseAmount : req.body.customAmount;
    const { lateFee, breakdown } = req.body;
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

    let updatedBreakdown = breakdown;
    if (!updatedBreakdown && baseAmount !== undefined) {
      updatedBreakdown = generateStatutoryBreakdown(currentBase);
    } else if (!updatedBreakdown) {
      updatedBreakdown = bill.breakdown && bill.breakdown.length ? bill.breakdown : generateStatutoryBreakdown(currentBase);
    }

    await bill.update({
      baseAmount: currentBase,
      breakdown: updatedBreakdown,
      fineAmount: currentFine,
      fineReason: fineReason !== undefined ? fineReason : bill.fineReason,
      deductionAmount: currentDeduction,
      deductionReason: deductionReason !== undefined ? deductionReason : bill.deductionReason,
      lateFee: currentLateFee,
      totalAmount,
    });

    const data = bill.toJSON();
    data.breakdown = ensureBreakdownWithFine(data.breakdown, currentBase, currentFine, fineReason !== undefined ? fineReason : bill.fineReason);
    data.amountInWords = numberToWords(totalAmount);
    data.amount = totalAmount;

    res.json({
      success: true,
      message: 'Bill adjusted successfully with statutory breakout and fine at the end.',
      data,
    });
  } catch (err) {
    console.error('AdjustBill error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  generateBills,
  generateBillsForSociety,
  listBills,
  myBills,
  getBill,
  updateBillStatus,
  adjustBill,
  numberToWords,
  generateStatutoryBreakdown,
  ensureBreakdownWithFine,
};
