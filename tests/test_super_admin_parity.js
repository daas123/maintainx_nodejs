process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://user:pass@localhost:5432/maintainx';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret1234567890';

const assert = require('assert');
const {
  Flat,
  User,
  UserFlat,
  MaintenanceBill,
  Expense,
  Income,
  Notice,
  Rule,
  SuperAdminAuditLog,
} = require('../models');
const superAdminController = require('../controllers/superAdminController');
const { requireSuperAdminRole } = require('../middleware/superAdminAuth');

function createMockRes() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.payload = data;
      return this;
    },
  };
}

async function runTests() {
  console.log('🧪 Testing Super Admin Full Building-Admin Parity & Role Restrictions...\n');

  const origAuditCreate = SuperAdminAuditLog.create;
  const origFlatFindByPk = Flat.findByPk;
  const origFlatFindAll = Flat.findAll;
  const origFlatUpdate = Flat.update;
  const origUserFindOne = User.findOne;
  const origUserUpdate = User.update;
  const origUserFlatFindByPk = UserFlat.findByPk;
  const origBillFindOne = MaintenanceBill.findOne;
  const origBillFindByPk = MaintenanceBill.findByPk;
  const origBillCreate = MaintenanceBill.create;
  const origExpenseCreate = Expense.create;
  const origExpenseFindByPk = Expense.findByPk;
  const origIncomeCreate = Income.create;
  const origIncomeFindByPk = Income.findByPk;
  const origNoticeCreate = Notice.create;
  const origNoticeFindByPk = Notice.findByPk;
  const origRuleCreate = Rule.create;
  const origRuleFindByPk = Rule.findByPk;

  try {
    SuperAdminAuditLog.create = async () => ({ id: 'audit-1' });
    User.findOne = async () => ({ id: 'actor-user-1' });
    User.update = async () => [1];
    Flat.update = async () => [1];

    const rootAdmin = { id: 'sa-1', email: 'superadmin@maintainx.com', role: 'SUPER_ADMIN' };
    const supportStaff = { id: 'staff-1', email: 'staff@maintainx.com', role: 'SUPPORT_STAFF' };

    // Test 1: Non-SUPER_ADMIN blocked by requireSuperAdminRole
    const res1 = createMockRes();
    let nextCalled = false;
    requireSuperAdminRole({ superAdmin: supportStaff }, res1, () => { nextCalled = true; });
    assert.strictEqual(nextCalled, false);
    assert.strictEqual(res1.statusCode, 403);
    console.log('✅ PASS 1: requireSuperAdminRole blocked SUPPORT_STAFF with 403.');

    // Test 2: Non-SUPER_ADMIN blocked from changing committeeRole in updateFlat
    Flat.findByPk = async () => ({
      id: 'flat-1',
      societyId: 1,
      wing: 'A',
      flatNumber: '101',
      committeeRole: 'SOCIETY_MEMBER',
      isBuildingAdmin: false,
      toJSON() { return { ...this }; },
      async save() { return this; },
    });
    const res2 = createMockRes();
    await superAdminController.updateFlat(
      {
        params: { flatId: 'flat-1' },
        body: { committeeRole: 'CHAIRMAN' },
        superAdmin: supportStaff,
      },
      res2
    );
    assert.strictEqual(res2.statusCode, 403);
    console.log('✅ PASS 2: updateFlat blocked non-SUPER_ADMIN from assigning committeeRole.');

    // Test 3: Super Admin approves pending join request
    let savedMapping = false;
    UserFlat.findByPk = async () => ({
      id: 'uf-1',
      userId: 'u-1',
      flatId: 'flat-1',
      societyId: 1,
      status: 'PENDING',
      user: { id: 'u-1', name: 'Asha', phone: '9888888888', flatId: null },
      flat: { id: 'flat-1', wing: 'A', flatNumber: '101' },
      async save() { savedMapping = true; return this; },
    });
    const res3 = createMockRes();
    await superAdminController.approveJoinRequest(
      { params: { userFlatId: 'uf-1' }, body: {}, superAdmin: rootAdmin },
      res3
    );
    assert.strictEqual(res3.statusCode, 200);
    assert.strictEqual(savedMapping, true);
    console.log('✅ PASS 3: Super Admin approved pending resident join request.');

    // Test 4: Super Admin generates monthly bills
    Flat.findAll = async () => [
      { id: 'flat-1', isMaintenanceExempt: false, maintenanceAmount: 2500 },
      { id: 'flat-2', isMaintenanceExempt: true, maintenanceAmount: 0, maintenanceNotes: 'Exempt' },
    ];
    MaintenanceBill.findOne = async () => null;
    let billsCreated = 0;
    MaintenanceBill.create = async () => { billsCreated++; return { id: `bill-${billsCreated}` }; };
    const res4 = createMockRes();
    await superAdminController.generateSocietyBills(
      {
        params: { id: '1' },
        body: { month: 12, year: 2026, overrideAmount: 3000 },
        superAdmin: rootAdmin,
      },
      res4
    );
    assert.strictEqual(res4.statusCode, 201);
    assert.strictEqual(res4.payload.data.created, 2);
    console.log('✅ PASS 4: Super Admin generated monthly bills for society (2 created).');

    // Test 5: Super Admin overrides bill with fine + deduction
    const billObj = {
      id: 'bill-1',
      societyId: 1,
      month: 12,
      year: 2026,
      baseAmount: 2500,
      fineAmount: 0,
      deductionAmount: 0,
      lateFee: 0,
      totalAmount: 2500,
      status: 'PENDING',
      statusHistory: [],
      flat: { wing: 'A', flatNumber: '101' },
      async save() { return this; },
    };
    MaintenanceBill.findByPk = async () => billObj;
    const res5 = createMockRes();
    await superAdminController.overrideMaintenanceBill(
      {
        params: { billId: 'bill-1' },
        body: {
          amount: 2500,
          fineAmount: 500,
          fineReason: 'Late night noise',
          deductionAmount: 200,
          deductionReason: 'Water credit',
          status: 'PENDING',
          reason: 'Adjusted fine and credit',
        },
        superAdmin: rootAdmin,
      },
      res5
    );
    assert.strictEqual(res5.statusCode, 200);
    assert.strictEqual(billObj.totalAmount, 2800);
    console.log('✅ PASS 5: Super Admin adjusted bill with fine (500) and deduction (200) -> ₹2800.');

    // Test 6: Super Admin Expense, Income, Notice, Rule CRUD
    Expense.create = async (d) => ({ id: 'exp-1', ...d });
    Expense.findByPk = async () => ({ id: 'exp-1', societyId: 1, category: 'LIFT', amount: 1500, async update() { return this; }, async destroy() {} });
    Income.create = async (d) => ({ id: 'inc-1', ...d });
    Income.findByPk = async () => ({ id: 'inc-1', societyId: 1, title: 'Shop Rent', amount: 5000, async destroy() {} });
    Notice.create = async (d) => ({ id: 'not-1', ...d });
    Notice.findByPk = async () => ({ id: 'not-1', societyId: 1, title: 'Water Cut', async destroy() {} });
    Rule.create = async (d) => ({ id: 'rul-1', ...d });
    Rule.findByPk = async () => ({ id: 'rul-1', societyId: 1, title: 'No Parking', async destroy() {} });

    const rExp = createMockRes();
    await superAdminController.createSocietyExpense({ params: { id: '1' }, body: { category: 'LIFT', amount: 1500, month: 12, year: 2026 }, superAdmin: rootAdmin }, rExp);
    assert.strictEqual(rExp.statusCode, 201);

    const rInc = createMockRes();
    await superAdminController.createSocietyIncome({ params: { id: '1' }, body: { title: 'Shop Rent', amount: 5000, month: 12, year: 2026 }, superAdmin: rootAdmin }, rInc);
    assert.strictEqual(rInc.statusCode, 201);

    const rNot = createMockRes();
    await superAdminController.createSocietyNotice({ params: { id: '1' }, body: { title: 'Water Cut', body: '10am to 12pm', type: 'ALERT' }, superAdmin: rootAdmin }, rNot);
    assert.strictEqual(rNot.statusCode, 201);

    const rRul = createMockRes();
    await superAdminController.createSocietyRule({ params: { id: '1' }, body: { title: 'No Parking', description: 'Keep gate clear' }, superAdmin: rootAdmin }, rRul);
    assert.strictEqual(rRul.statusCode, 201);

    console.log('✅ PASS 6: Super Admin created Expense, Income, Notice, and Rule with audit logs.');
    console.log('\n🎉 ALL SUPER ADMIN FULL PARITY TESTS PASSED!');
  } finally {
    SuperAdminAuditLog.create = origAuditCreate;
    Flat.findByPk = origFlatFindByPk;
    Flat.findAll = origFlatFindAll;
    Flat.update = origFlatUpdate;
    User.findOne = origUserFindOne;
    User.update = origUserUpdate;
    UserFlat.findByPk = origUserFlatFindByPk;
    MaintenanceBill.findOne = origBillFindOne;
    MaintenanceBill.findByPk = origBillFindByPk;
    MaintenanceBill.create = origBillCreate;
    Expense.create = origExpenseCreate;
    Expense.findByPk = origExpenseFindByPk;
    Income.create = origIncomeCreate;
    Income.findByPk = origIncomeFindByPk;
    Notice.create = origNoticeCreate;
    Notice.findByPk = origNoticeFindByPk;
    Rule.create = origRuleCreate;
    Rule.findByPk = origRuleFindByPk;
  }
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
