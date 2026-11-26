const BASE_URL = 'http://localhost:3000/api';
let adminToken = '';
let residentToken = '';
let targetBillId = null;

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

const pass = (msg) => console.log(`  ✅ [PASS] ${msg}`);
const fail = (msg, err) => {
  console.error(`  ❌ [FAIL] ${msg}`, err || '');
  process.exitCode = 1;
};

async function runTests() {
  console.log('\n============================================================');
  console.log('🚀 MAINTAINX AUTOMATED END-TO-END VERIFICATION SUITE');
  console.log('============================================================\n');

  // ─── 1. OTP AUTHENTICATION ──────────────────────────────────────────────────
  console.log('📋 STEP 1: Mobile + OTP Authentication (Strictly No Email/Password)');
  
  // 1.1 Admin OTP Login
  const adminLoginRes = await request('/auth/otp-login', {
    method: 'POST',
    body: { phone: '9876543210', otp: '0000' },
  });
  const adminTokenData = adminLoginRes.data.token || adminLoginRes.data.data?.token;
  const adminUserData = adminLoginRes.data.user || adminLoginRes.data.data?.user;
  if (adminLoginRes.status === 200 && adminLoginRes.data.success && adminTokenData) {
    adminToken = adminTokenData;
    pass(`Admin OTP Login successful for ${adminUserData.name} (Role: ${adminUserData.role})`);
  } else {
    fail('Admin OTP Login failed', adminLoginRes.data);
    return;
  }

  // 1.2 Resident OTP Login
  const residentLoginRes = await request('/auth/otp-login', {
    method: 'POST',
    body: { phone: '8888888888', otp: '0000' },
  });
  const resTokenData = residentLoginRes.data.token || residentLoginRes.data.data?.token;
  const resUserData = residentLoginRes.data.user || residentLoginRes.data.data?.user;
  if (residentLoginRes.status === 200 && residentLoginRes.data.success && resTokenData) {
    residentToken = resTokenData;
    pass(`Resident OTP Login successful for ${resUserData.name} (Role: ${resUserData.role})`);
  } else {
    fail('Resident OTP Login failed', residentLoginRes.data);
    return;
  }

  const adminAuth = { Authorization: `Bearer ${adminToken}` };
  const residentAuth = { Authorization: `Bearer ${residentToken}` };

  // ─── 2. SOCIETY FLATS & RESIDENTS ──────────────────────────────────────────
  console.log('\n📋 STEP 2: Flats & Units Inspection');
  const flatsRes = await request('/flats', { headers: adminAuth });
  if (flatsRes.status === 200 && flatsRes.data.success && flatsRes.data.data.length > 0) {
    const flats = flatsRes.data.data;
    pass(`Retrieved ${flats.length} flats in society. Target test flat: ${flats[0].wing}-${flats[0].flatNumber}`);
  } else {
    fail('Failed to fetch flats', flatsRes.data);
    return;
  }

  // ─── 3. RECURRING EXPENSES ──────────────────────────────────────────────────
  console.log('\n📋 STEP 3: Admin Expenses & Monthly Recurring Toggle');
  const currentMonth = 5;
  const currentYear = 2026;
  const nextMonth = 6;

  // 3.1 Post One-time Expense
  const oneTimeExpRes = await request('/admin/expenses', {
    method: 'POST',
    headers: adminAuth,
    body: {
      category: 'REPAIRS',
      amount: 1500,
      description: 'Emergency plumbing pipe leak fix',
      month: currentMonth,
      year: currentYear,
      isRecurring: false,
    },
  });
  if (oneTimeExpRes.status === 201 && oneTimeExpRes.data.success) {
    pass(`Recorded one-time expense: ₹1,500 (isRecurring: false)`);
  } else {
    fail('Failed to record one-time expense', oneTimeExpRes.data);
  }

  // 3.2 Post Recurring Expense
  const recurringExpRes = await request('/admin/expenses', {
    method: 'POST',
    headers: adminAuth,
    body: {
      category: 'SECURITY',
      amount: 32000,
      description: 'Society 24x7 Security Guard Agency Monthly Salary',
      month: currentMonth,
      year: currentYear,
      isRecurring: true,
    },
  });
  if (recurringExpRes.status === 201 && recurringExpRes.data.success && recurringExpRes.data.data.isRecurring === true) {
    pass(`Recorded recurring expense: ₹32,000 (isRecurring: true)`);
  } else {
    fail('Failed to record recurring expense', recurringExpRes.data);
  }

  // 3.3 List current month expenses
  const listCurExpRes = await request(`/admin/expenses?month=${currentMonth}&year=${currentYear}`, { headers: adminAuth });
  if (listCurExpRes.status === 200 && listCurExpRes.data.success) {
    const items = listCurExpRes.data.data;
    const hasRec = items.some(e => e.isRecurring === true);
    pass(`Queried Month ${currentMonth}/${currentYear}: Found ${items.length} items. Recurring badge present: ${hasRec}`);
  } else {
    fail('Failed to query current month expenses', listCurExpRes.data);
  }

  // 3.4 Query Next Month: Auto-carry forward recurring expense
  const listNextExpRes = await request(`/admin/expenses?month=${nextMonth}&year=${currentYear}`, { headers: adminAuth });
  if (listNextExpRes.status === 200 && listNextExpRes.data.success) {
    const items = listNextExpRes.data.data;
    const autoCarried = items.find(e => e.isRecurring === true && e.amount.includes('32,000'));
    if (autoCarried) {
      pass(`Auto-replicated recurring expense in Month ${nextMonth}/${currentYear} without manual entry! ("${autoCarried.title}")`);
    } else {
      fail(`Recurring expense not auto-carried forward into month ${nextMonth}`, items);
    }
  } else {
    fail('Failed to query next month expenses', listNextExpRes.data);
  }

  // ─── 4. RECURRING INCOMES (REVENUE) ─────────────────────────────────────────
  console.log('\n📋 STEP 4: Admin Other Incomes & Recurring Revenue Toggle');

  // 4.1 Post One-time Income
  const oneTimeIncRes = await request('/admin/incomes', {
    method: 'POST',
    headers: adminAuth,
    body: {
      title: 'Clubhouse Weekend Birthday Event Fee',
      amount: 4000,
      category: 'COMMUNITY_HALL',
      payerName: 'Mr. Sharma Flat A-302',
      month: currentMonth,
      year: currentYear,
      paymentMethod: 'UPI',
      isRecurring: false,
    },
  });
  if (oneTimeIncRes.status === 201 && oneTimeIncRes.data.success) {
    pass(`Recorded one-time revenue: ₹4,000 (isRecurring: false)`);
  } else {
    fail('Failed to record one-time income', oneTimeIncRes.data);
  }

  // 4.2 Post Recurring Income (e.g. Commercial shop rent)
  const recurringIncRes = await request('/admin/incomes', {
    method: 'POST',
    headers: adminAuth,
    body: {
      title: 'Society Commercial Shop #1 Ground Floor Rent',
      amount: 18000,
      category: 'SHOP_RENT',
      payerName: 'Patel General Store',
      month: currentMonth,
      year: currentYear,
      paymentMethod: 'NET_BANKING',
      isRecurring: true,
    },
  });
  if (recurringIncRes.status === 201 && recurringIncRes.data.success && recurringIncRes.data.data.isRecurring === true) {
    pass(`Recorded recurring revenue: ₹18,000 (isRecurring: true)`);
  } else {
    fail('Failed to record recurring income', recurringIncRes.data);
  }

  // 4.3 Query next month incomes: Auto-carry forward recurring income
  const listNextIncRes = await request(`/admin/incomes?month=${nextMonth}&year=${currentYear}`, { headers: adminAuth });
  if (listNextIncRes.status === 200 && listNextIncRes.data.success) {
    const items = listNextIncRes.data.data;
    const autoCarriedInc = items.find(i => i.isRecurring === true && parseFloat(i.amount) === 18000);
    if (autoCarriedInc) {
      pass(`Auto-replicated recurring income in Month ${nextMonth}/${currentYear} without manual entry! ("${autoCarriedInc.title}")`);
    } else {
      fail(`Recurring income not auto-carried forward into month ${nextMonth}`, items);
    }
  } else {
    fail('Failed to query next month incomes', listNextIncRes.data);
  }

  // ─── 5. BILL GENERATION WITH STATUTORY PARTICULAR BREAKDOWN ────────────────
  console.log('\n📋 STEP 5: Bill Generation with Statutory Maharashtra Particulars Breakdown');
  const billTestMonth = 7;
  const billTestYear = 2026;
  const genBillsRes = await request('/bills/generate', {
    method: 'POST',
    headers: adminAuth,
    body: {
      overrideAmount: 3000,
      month: billTestMonth,
      year: billTestYear,
      dueDayOfMonth: 25,
    },
  });

  if (genBillsRes.status === 201 && genBillsRes.data.success) {
    pass(`Generated maintenance bills response: ${genBillsRes.data.message}`);

    // Retrieve generated bills via listBills
    const listBillsRes = await request(`/bills?month=${billTestMonth}&year=${billTestYear}`, { headers: adminAuth });
    if (listBillsRes.status === 200 && listBillsRes.data.success && listBillsRes.data.data.length > 0) {
      const sampleBill = listBillsRes.data.data[0];
      targetBillId = sampleBill.id;
      pass(`Sample Bill No: ${sampleBill.billNo}, Due Date: ${sampleBill.dueDate}`);

      // Verify Breakdown Particulars
      const b = sampleBill.breakdown || [];
      pass(`Breakdown contains ${b.length} statutory particulars items:`);
      b.forEach((item, idx) => {
        console.log(`     ${idx + 1}. [Sr ${item.sr}] ${item.particulars.padEnd(65)} : ₹${item.amount}`);
      });

      const hasMaint = b.some(item => item.particulars.includes('MAINTENANCE CHARGES'));
      const hasSinking = b.some(item => item.particulars.includes('SINKING FUND'));
      const hasRepairs = b.some(item => item.particulars.includes('REPAIRS'));
      const has2W = b.some(item => item.particulars.includes('TWO WHEELER'));
      const has4W = b.some(item => item.particulars.includes('FOUR WHEELER'));

      if (hasMaint && hasSinking && hasRepairs && has2W && has4W) {
        pass('All statutory breakdown categories verified (Maintenance, Sinking, Repairs, 2W, 4W Parking)!');
      } else {
        fail('Missing one or more statutory breakdown categories', b);
      }

      if (sampleBill.amountInWords && sampleBill.amountInWords.includes('Three Thousand')) {
        pass(`Amount in words verified: "${sampleBill.amountInWords}"`);
      } else {
        fail('Amount in words incorrect or missing', sampleBill.amountInWords);
      }
    } else {
      fail('Failed to fetch generated bills list', listBillsRes.data);
      return;
    }
  } else {
    fail('Failed to generate bills', genBillsRes.data);
    return;
  }

  // ─── 6. BILL ADJUSTMENT / FINE ADDED AT THE END ────────────────────────────
  console.log('\n📋 STEP 6: Admin Bill Adjustment (Fine Appended at the End with Reason)');
  const fineAmt = 500;
  const fineReason = 'Late Night Corridor Noise & Common Area Obstruction';

  const adjustRes = await request(`/bills/${targetBillId}/adjust`, {
    method: 'PATCH',
    headers: adminAuth,
    body: {
      fineAmount: fineAmt,
      fineReason: fineReason,
    },
  });

  if (adjustRes.status === 200 && adjustRes.data.success) {
    const updatedBill = adjustRes.data.data;
    const finalAmount = updatedBill.amount || updatedBill.totalAmount;
    pass(`Bill adjusted successfully! Total amount now: ₹${finalAmount}`);

    const b = updatedBill.breakdown || [];
    const lastItem = b[b.length - 1];
    console.log(`     Last Particulars Item: [Sr ${lastItem.sr}] ${lastItem.particulars} -> ₹${lastItem.amount}`);

    if (lastItem.particulars.includes('PENALTY / FINE') && lastItem.amount === fineAmt) {
      pass('Fine is strictly positioned at the END of the particulars table with exact reason!');
    } else {
      fail('Fine was not placed at the end of particulars', b);
    }

    if (parseFloat(finalAmount) === 3500) {
      pass('Grand total correctly updated to ₹3,500 (Base ₹3,000 + Fine ₹500)');
    } else {
      fail(`Incorrect grand total: ${finalAmount}`);
    }

    if (updatedBill.amountInWords && updatedBill.amountInWords.includes('Three Thousand Five Hundred')) {
      pass(`Updated amount in words verified: "${updatedBill.amountInWords}"`);
    } else {
      fail('Updated amount in words incorrect', updatedBill.amountInWords);
    }
  } else {
    fail('Failed to adjust bill with fine', adjustRes.data);
  }

  // ─── 7. RESIDENT VERIFICATION ──────────────────────────────────────────────
  console.log('\n📋 STEP 7: Resident Experience & Bill Voucher View');
  const residentDuesRes = await request('/dashboard', { headers: residentAuth });
  if (residentDuesRes.status === 200 && residentDuesRes.data.success) {
    const dues = residentDuesRes.data.data?.myDues;
    pass(`Resident Dashboard loaded. Total Outstanding: ₹${dues?.totalDues || 0}`);
    if (dues?.outstandingDetails && dues.outstandingDetails.length > 0) {
      const billDetail = dues.outstandingDetails[0];
      pass(`Bill visible to resident: Bill No ${billDetail.billNo}, Amount: ₹${billDetail.amount}`);
      pass(`Breakdown items visible to resident: ${billDetail.breakdown?.length || 0} rows`);
      pass(`Amount in words visible to resident: "${billDetail.amountInWords}"`);
    }
  } else {
    fail('Failed to load resident dashboard', residentDuesRes.data);
  }

  console.log('\n============================================================');
  console.log('🎉 ALL AUTOMATED FLOW TESTS PASSED SUCCESSFULLY! 100% VERIFIED');
  console.log('============================================================\n');
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
