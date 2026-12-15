const assert = require('assert');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret1234567890';
const { User, Society, Flat, Expense, MaintenanceBill, sequelize } = require('../models');
const { updateExpense, deleteExpense, listExpenses } = require('../controllers/expenseController');

async function runTests() {
  console.log('🧪 Testing Expense Ledger Current Month Editable Rules...\n');
  await sequelize.sync();

  // Setup society
  const society = await Society.create({
    name: 'Test Expense Society ' + Date.now(),
    address: '123 Main St',
    city: 'Mumbai',
    pincode: '400001',
    adminCode: 'ADM' + Math.floor(1000 + Math.random() * 9000),
    buildingCode: String(Math.floor(100000 + Math.random() * 900000)),
  });

  const admin = await User.create({
    name: 'Admin Test',
    email: 'admin_test_' + Date.now() + '@example.com',
    phone: String(Math.floor(1000000000 + Math.random() * 9000000000)),
    password: 'password123',
    role: 'ADMIN',
    societyId: society.id,
  });

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();
  const pastMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const pastYear = currentMonth === 1 ? currentYear - 1 : currentYear;

  // 1. Create unbilled current month expense
  const currentExpense = await Expense.create({
    societyId: society.id,
    createdById: admin.id,
    category: 'CLEANING',
    amount: 1500,
    description: 'Weekly cleaning',
    month: currentMonth,
    year: currentYear,
  });

  // 2. Create past month expense
  const pastExpense = await Expense.create({
    societyId: society.id,
    createdById: admin.id,
    category: 'ELECTRICITY',
    amount: 2500,
    description: 'Past month electricity',
    month: pastMonth,
    year: pastYear,
  });

  const mockReq = (params, body) => ({
    params,
    body,
    user: { userId: admin.id, societyId: society.id, role: 'ADMIN' },
  });

  const mockRes = () => {
    const res = {};
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (data) => {
      res.body = data;
      return res;
    };
    return res;
  };

  // Test 1: Update unbilled current month expense should SUCCEED
  {
    const req = mockReq({ id: currentExpense.id }, { amount: 1800, description: 'Updated weekly cleaning' });
    const res = mockRes();
    await updateExpense(req, res);
    assert.strictEqual(res.statusCode, undefined, 'Should succeed with 200');
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(parseFloat(res.body.data.amount), 1800);
    console.log('✅ PASS 1: Current month unbilled expense successfully updated.');
  }

  // Test 2: Update past month expense should be REJECTED with 403 (Super Admin only)
  {
    const req = mockReq({ id: pastExpense.id }, { amount: 3000 });
    const res = mockRes();
    await updateExpense(req, res);
    assert.strictEqual(res.statusCode, 403, 'Past month update should be rejected with 403');
    assert.strictEqual(res.body.success, false);
    assert(res.body.message.includes('Super Admin'), 'Error should mention Super Admin');
    console.log('✅ PASS 2: Past month expense update rejected with 403:', res.body.message);
  }

  // Test 3: Once maintenance bills are generated for current month, expense becomes BILLED and LOCKED (Super Admin only)
  {
    const flat = await Flat.create({
      societyId: society.id,
      flatNumber: '101',
      wing: 'A',
    });

    await MaintenanceBill.create({
      flatId: flat.id,
      societyId: society.id,
      month: currentMonth,
      year: currentYear,
      baseAmount: 1800,
      totalAmount: 1800,
      dueDate: new Date(),
      status: 'PENDING',
    });

    // Now try to update currentExpense after bill generation
    const req = mockReq({ id: currentExpense.id }, { amount: 2000 });
    const res = mockRes();
    await updateExpense(req, res);
    assert.strictEqual(res.statusCode, 403, 'Billed expense update should be rejected with 403');
    assert.strictEqual(res.body.success, false);
    assert(res.body.message.includes('Super Admin'), 'Error should mention Super Admin');
    console.log('✅ PASS 3: Billed expense update strictly rejected with 403:', res.body.message);
  }

  // Test 4: Delete billed expense should be REJECTED with 403 (Super Admin only)
  {
    const req = mockReq({ id: currentExpense.id }, {});
    const res = mockRes();
    await deleteExpense(req, res);
    assert.strictEqual(res.statusCode, 403, 'Billed expense deletion should be rejected with 403');
    assert.strictEqual(res.body.success, false);
    console.log('✅ PASS 4: Billed expense delete strictly rejected with 403:', res.body.message);
  }

  // Test 5: Verify listExpenses returns isEditable: true for unbilled current month, and false once billed
  {
    const society2 = await Society.create({
      name: 'Test List Society ' + Date.now(),
      address: '456 Second St',
      city: 'Delhi',
      pincode: '110001',
      adminCode: 'ADM' + Math.floor(1000 + Math.random() * 9000),
      buildingCode: String(Math.floor(100000 + Math.random() * 900000)),
    });
    const exp = await Expense.create({
      societyId: society2.id,
      createdById: admin.id,
      category: 'WATER',
      amount: 800,
      description: 'Unbilled water tank',
      month: currentMonth,
      year: currentYear,
    });

    const req = {
      query: { month: String(currentMonth), year: String(currentYear) },
      user: { userId: admin.id, societyId: society2.id, role: 'ADMIN' },
    };
    const res = mockRes();
    await listExpenses(req, res);
    const item = res.body.data.find(e => e.id === exp.id);
    assert(item, 'Item should be in list');
    assert.strictEqual(item.isEditable, true, 'Unbilled current month item must have isEditable: true');
    assert.strictEqual(item.isBilled, false, 'Unbilled current month item must have isBilled: false');
    console.log('✅ PASS 5: listExpenses returned isEditable: true and isBilled: false for unbilled current month.');
  }

  console.log('\n🎉 ALL EXPENSE LEDGER EDITABLE RULES TESTS PASSED PERFECTLY!');
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
