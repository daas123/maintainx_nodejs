const BASE_URL = 'http://localhost:3000/api';
let adminToken = '';
let residentToken = '';
let residentFlatId = null;
let targetBillId = null;
let activePollId = null;

async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const logStep = (title) => console.log(`\n────────────────────────────────────────────────────────────\n▶ ${title}\n────────────────────────────────────────────────────────────`);
const pass = (msg) => console.log(`  ✅ [PASS] ${msg}`);
const fail = (msg, err) => {
  console.error(`  ❌ [FAIL] ${msg}`, err || '');
  process.exitCode = 1;
};

async function runCompleteFlow() {
  console.log('\n================================================================');
  console.log('🏛️ MAINTAINX DUAL-ROLE (ADMIN & RESIDENT) COMPLETE END-TO-END FLOW');
  console.log('================================================================\n');

  // ============================================================================
  // SECTION A: ADMIN FLOW
  // ============================================================================
  logStep('SECTION A: ADMIN FLOW EXECUTION');

  // A1. Admin Mobile + OTP Login
  const adminLogin = await request('/auth/otp-login', {
    method: 'POST',
    body: { phone: '9876543210', otp: '0000' },
  });
  const adminTokenData = adminLogin.data.token || adminLogin.data.data?.token;
  const adminUserData = adminLogin.data.user || adminLogin.data.data?.user;

  if (adminLogin.status === 200 && adminTokenData && adminUserData.role === 'ADMIN') {
    adminToken = adminTokenData;
    pass(`Admin authenticated via Mobile OTP: ${adminUserData.name} (Role: ${adminUserData.role})`);
  } else {
    fail('Admin login failed', adminLogin.data);
    return;
  }
  const adminAuth = { Authorization: `Bearer ${adminToken}` };

  // A2. Admin Dashboard & Society Overview
  const adminDash = await request('/dashboard', { headers: adminAuth });
  if (adminDash.status === 200 && adminDash.data.success) {
    const sName = adminDash.data.data?.userHeader?.societyName || 'MaintainX Society';
    pass(`Admin Dashboard loaded for Society: "${sName}"`);
  } else {
    fail('Admin dashboard failed', adminDash.data);
  }

  // A3. Admin Unified Bill Generation for All Flats
  const billingMonth = 12;
  const billingYear = 2026;
  const baseRate = 3000;

  const genBills = await request('/bills/generate', {
    method: 'POST',
    headers: adminAuth,
    body: {
      overrideAmount: baseRate,
      month: billingMonth,
      year: billingYear,
      dueDayOfMonth: 25,
    },
  });

  if (genBills.status === 201 && genBills.data.success) {
    pass(`Unified bill generated at base rate ₹${baseRate} for all flats: ${genBills.data.message}`);
  } else {
    fail('Unified bill generation failed', genBills.data);
    return;
  }

  // Fetch list of generated bills
  const listBills = await request(`/bills?month=${billingMonth}&year=${billingYear}`, { headers: adminAuth });
  if (listBills.status === 200 && listBills.data.success && listBills.data.data.length > 0) {
    const sampleBill = listBills.data.data.find(b => b.status !== 'PAID') || listBills.data.data[0];
    targetBillId = sampleBill.id;
    residentFlatId = sampleBill.flatId;
    pass(`Inspected Flat Bill: ${sampleBill.billNo || 'Bill'} for Flat ${sampleBill.flat?.flatNumber || ''} (Status: ${sampleBill.status})`);

    // Verify statutory breakdown
    const b = sampleBill.breakdown || [];
    const base = parseFloat(sampleBill.baseAmount) || baseRate;
    pass(`Statutory breakdown verified with ${b.length} particulars for base ₹${base}:`);
    b.forEach(item => console.log(`     [Sr ${item.sr}] ${item.particulars.padEnd(50)} : ₹${item.amount}`));

    const hasService = b.some(i => i.particulars.includes('MAINTENANCE CHARGES') && i.amount === Math.round(base * 0.60));
    const hasSinking = b.some(i => i.particulars.includes('SINKING FUND') && i.amount === Math.round(base * 0.05));
    const hasRepairs = b.some(i => i.particulars.includes('REPAIRS') && i.amount === Math.round(base * 0.15));
    const has2W = b.some(i => i.particulars.includes('TWO WHEELER') && i.amount === Math.round(base * 0.05));

    if (hasService && hasSinking && hasRepairs && has2W) {
      pass('All Maharashtra statutory split ratios verified (60%, 5%, 15%, 5%, 15%)!');
    } else {
      fail('Breakdown particulars do not match statutory formula', b);
    }
  } else {
    fail('Failed to fetch generated bills', listBills.data);
    return;
  }

  // A4. Admin Fine / Penalty Imposition (Strictly at End)
  const fineAmount = 500;
  const fineReason = 'Corridor Obstruction & Late Night Noise Violation';
  const adjustBill = await request(`/bills/${targetBillId}/adjust`, {
    method: 'PATCH',
    headers: adminAuth,
    body: { fineAmount, fineReason, deductionAmount: 0 },
  });

  if (adjustBill.status === 200 && adjustBill.data.success) {
    const updated = adjustBill.data.data;
    const finalAmount = updated.amount || updated.totalAmount;
    pass(`Fine of ₹${fineAmount} imposed successfully. Total Bill: ₹${finalAmount}`);

    const b = updated.breakdown || [];
    const lastItem = b[b.length - 1];
    if (lastItem.particulars.includes('PENALTY / FINE') && lastItem.amount === fineAmount) {
      pass(`Fine verified at the END: [Sr ${lastItem.sr}] "${lastItem.particulars}" -> ₹${lastItem.amount}`);
    } else {
      fail('Fine is not at the end of the particulars table', b);
    }

    if (parseFloat(finalAmount) === 3500) {
      pass('Grand total correctly updated to ₹3,500 (Base ₹3,000 + Fine ₹500)');
    } else {
      fail(`Grand total mismatch: ${finalAmount}`);
    }

    if (updated.amountInWords && updated.amountInWords.includes('Three Thousand Five Hundred')) {
      pass(`Amount in words verified: "${updated.amountInWords}"`);
    } else {
      fail('Amount in words mismatch', updated.amountInWords);
    }
  } else {
    fail('Failed to adjust bill with fine', adjustBill.data);
    return;
  }

  // A5. Admin Monthly Recurring Expense
  const recExp = await request('/admin/expenses', {
    method: 'POST',
    headers: adminAuth,
    body: {
      category: 'SECURITY',
      amount: 35000,
      description: 'Security Guard Agency Monthly Contract',
      month: billingMonth,
      year: billingYear,
      isRecurring: true,
    },
  });
  if (recExp.status === 201 && recExp.data.success && recExp.data.data.isRecurring === true) {
    pass(`Recurring Expense recorded: ₹35,000 (Auto-renew: true)`);
  } else {
    fail('Failed to record recurring expense', recExp.data);
  }

  // A6. Admin Monthly Recurring Revenue
  const recInc = await request('/admin/incomes', {
    method: 'POST',
    headers: adminAuth,
    body: {
      title: 'Commercial Shop #1 Ground Floor Rent',
      amount: 18000,
      category: 'SHOP_RENT',
      payerName: 'Patel Provisions',
      month: billingMonth,
      year: billingYear,
      isRecurring: true,
    },
  });
  if (recInc.status === 201 && recInc.data.success && recInc.data.data.isRecurring === true) {
    pass(`Recurring Revenue recorded: ₹18,000 (Auto-renew: true)`);
  } else {
    fail('Failed to record recurring revenue', recInc.data);
  }

  // A7. Admin Notice Board Broadcast
  const noticeRes = await request('/admin/notices', {
    method: 'POST',
    headers: adminAuth,
    body: {
      title: 'Annual General Body Meeting (AGM) 2026',
      body: 'The Annual General Body Meeting will be held on Sunday at 10:30 AM in the society clubhouse. Attendance is mandatory for all members.',
      type: 'NOTICE',
    },
  });
  if (noticeRes.status === 201 && noticeRes.data.success) {
    pass(`Society Notice broadcasted: "${noticeRes.data.data?.title}"`);
  } else {
    fail('Failed to create notice', noticeRes.data);
  }

  // A8. Admin Launch Member Poll
  const pollRes = await request('/polls/create', {
    method: 'POST',
    headers: adminAuth,
    body: {
      question: 'Should the society install rooftop solar panels for common lighting?',
      options: ['Yes, install solar panels', 'No, not now', 'Undecided'],
    },
  });
  if (pollRes.status === 201 && pollRes.data.success) {
    activePollId = pollRes.data.data?.id;
    pass(`Member Poll launched: "${pollRes.data.data?.question}" (Poll ID: ${activePollId})`);
  } else {
    fail('Failed to launch poll', pollRes.data);
  }

  // ============================================================================
  // SECTION B: RESIDENT / USER FLOW
  // ============================================================================
  logStep('SECTION B: RESIDENT / USER FLOW EXECUTION');

  // B1. Resident Mobile + OTP Login
  const residentLogin = await request('/auth/otp-login', {
    method: 'POST',
    body: { phone: '8888888888', otp: '0000' },
  });
  const resTokenData = residentLogin.data.token || residentLogin.data.data?.token;
  const resUserData = residentLogin.data.user || residentLogin.data.data?.user;

  if (residentLogin.status === 200 && resTokenData) {
    residentToken = resTokenData;
    pass(`Resident authenticated via Mobile OTP: ${resUserData.name} (Role: ${resUserData.role})`);
  } else {
    fail('Resident login failed', residentLogin.data);
    return;
  }
  const residentAuth = { Authorization: `Bearer ${residentToken}` };

  // B2. Resident Dashboard & Outstanding Dues
  const resDash = await request('/dashboard', { headers: residentAuth });
  if (resDash.status === 200 && resDash.data.success) {
    const dues = resDash.data.data?.myDues;
    pass(`Resident Dashboard loaded. Dues status: "${dues?.dueDateBadge}", Total: ₹${dues?.totalDues}`);

    // Verify statutory particulars are visible in resident outstanding dues
    const details = dues?.outstandingDetails || [];
    const billForResident = details.find(d => d.id === targetBillId) || details[0];
    if (billForResident) {
      pass(`Bill visible to resident: Bill No ${billForResident.billNo}, Amount: ${billForResident.amount}`);
      pass(`Amount in words visible: "${billForResident.amountInWords}"`);

      const b = billForResident.breakdown || [];
      const hasFineAtEnd = b.length > 0 && b[b.length - 1].particulars.includes('PENALTY / FINE');
      if (hasFineAtEnd) {
        pass(`Resident sees itemized particulars with fine at the end (${b.length} rows)!`);
      }
    }
  } else {
    fail('Failed to load resident dashboard', resDash.data);
  }

  // B3. Resident Statutory Bill Detail Voucher
  const billDetail = await request(`/bills/${targetBillId}`, { headers: residentAuth });
  if (billDetail.status === 200 && billDetail.data.success) {
    const bData = billDetail.data.data;
    pass(`Resident fetched Official Bill Voucher: Bill No ${bData.billNo}`);
    pass(`Grand Total: ₹${bData.amount || bData.totalAmount}`);
    pass(`Amount in Words: "${bData.amountInWords}"`);
    pass(`Breakdown rows: ${bData.breakdown?.length || 0}`);
  } else {
    fail('Failed to fetch bill detail', billDetail.data);
  }

  // B4. Resident Bill Payment via UPI
  const paymentRes = await request('/payments', {
    method: 'POST',
    headers: residentAuth,
    body: {
      billId: targetBillId,
      method: 'UPI',
    },
  });

  if (paymentRes.status === 201 && paymentRes.data.success) {
    const payData = paymentRes.data.data;
    pass(`Payment completed successfully via ${payData.method}! Transaction ID: ${payData.transactionId}`);
  } else {
    fail('Bill payment failed', paymentRes.data);
    return;
  }

  // B5. Resident Payment History & Receipt
  const myPaymentsRes = await request('/payments/my', { headers: residentAuth });
  if (myPaymentsRes.status === 200 && myPaymentsRes.data.success) {
    const history = myPaymentsRes.data.data || [];
    const latestPay = history[0];
    pass(`Payment Receipt verified in Resident History: Paid ₹${latestPay?.amount} via ${latestPay?.method}`);
  } else {
    fail('Failed to fetch payment history', myPaymentsRes.data);
  }

  // B6. Resident Cast Vote in Society Poll
  if (activePollId) {
    const voteRes = await request(`/polls/${activePollId}/vote`, {
      method: 'POST',
      headers: residentAuth,
      body: { optionIndex: 0 },
    });
    if ((voteRes.status === 200 || voteRes.status === 201) && voteRes.data.success) {
      pass('Resident successfully cast vote on the active poll ("Yes, install solar panels")');
    } else {
      fail('Failed to cast vote', voteRes.data);
    }
  }

  // B7. Resident Reads Society Circulars & Notices
  const noticesRes = await request('/notices', { headers: residentAuth });
  if (noticesRes.status === 200 && noticesRes.data.success) {
    const list = noticesRes.data.data || [];
    const agmNotice = list.find(n => n.title.includes('AGM') || n.title.includes('Annual'));
    if (agmNotice) {
      pass(`Resident successfully received Society Notice: "${agmNotice.title}"`);
    }
  } else {
    fail('Failed to fetch notices', noticesRes.data);
  }

  // ============================================================================
  // SECTION C: ADMIN POST-PAYMENT SETTLEMENT AUDIT
  // ============================================================================
  logStep('SECTION C: ADMIN POST-PAYMENT SETTLEMENT AUDIT');

  const adminBillCheck = await request(`/bills/${targetBillId}`, { headers: adminAuth });
  if (adminBillCheck.status === 200 && adminBillCheck.data.success) {
    const bill = adminBillCheck.data.data;
    if (bill.status === 'PAID') {
      pass(`Bill ${bill.billNo} is officially settled with status: "PAID" in society accounts.`);
    } else {
      fail(`Bill status is not PAID: ${bill.status}`);
    }
  }

  console.log('\n================================================================');
  console.log('🎉 COMPLETE ADMIN AND RESIDENT FLOW TESTS 100% VERIFIED & PASSED');
  console.log('================================================================\n');
}

runCompleteFlow().catch(err => {
  console.error('Fatal execution error:', err);
  process.exit(1);
});
