process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://user:pass@localhost:5432/maintainx';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret1234567890';

const assert = require('assert');
const { MaintenanceBill, Flat, User, Society } = require('../models');
const { generateBills, listBills } = require('../controllers/billController');

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
  return res;
}

async function runTests() {
  console.log('🧪 Testing Bill Generation Registration Month & Duplicate Rules...\n');

  const origSocietyFindByPk = Society.findByPk;
  const origUserFindByPk = User.findByPk;
  const origBillCount = MaintenanceBill.count;
  const origBillFindOne = MaintenanceBill.findOne;
  const origBillCreate = MaintenanceBill.create;
  const origBillFindAll = MaintenanceBill.findAll;
  const origFlatFindAll = Flat.findAll;

  try {
    // Admin & Society registered on September 10, 2026
    const regDate = new Date('2026-09-10T10:00:00+05:30');
    Society.findByPk = async () => ({ id: 1, createdAt: regDate, defaultMaintenanceAmount: 3000 });
    User.findByPk = async () => ({ id: 'admin-1', createdAt: regDate, role: 'ADMIN' });
    Flat.findAll = async () => [
      { id: 'flat-1', flatNumber: '101', wing: 'A', isActive: true, isMaintenanceExempt: false, maintenanceAmount: null },
    ];

    // 1. Reject month BEFORE September 2026 (e.g. August 2026)
    MaintenanceBill.count = async () => 0;
    const preRegRes = createMockRes();
    await generateBills({
      user: { userId: 'admin-1', societyId: 1, role: 'ADMIN' },
      body: { month: 8, year: 2026, overrideAmount: 3000 },
    }, preRegRes);
    assert.strictEqual(preRegRes.statusCode, 400);
    assert.strictEqual(preRegRes.body.success, false);
    assert(preRegRes.body.message.includes('September 2026'), `Expected September 2026 in message, got: ${preRegRes.body.message}`);
    console.log('✅ PASS 1: Rejected bill generation before registration month (August 2026):', preRegRes.body.message);

    // 2. Reject future month (e.g. next year)
    const futureRes = createMockRes();
    await generateBills({
      user: { userId: 'admin-1', societyId: 1, role: 'ADMIN' },
      body: { month: 1, year: new Date().getFullYear() + 1, overrideAmount: 3000 },
    }, futureRes);
    assert.strictEqual(futureRes.statusCode, 400);
    assert.strictEqual(futureRes.body.success, false);
    console.log('✅ PASS 2: Rejected future month bill generation:', futureRes.body.message);

    // 3. Allow generating for September 2026 (registration month) when not yet generated
    let createdCount = 0;
    MaintenanceBill.count = async () => 0;
    MaintenanceBill.findOne = async () => null;
    MaintenanceBill.create = async (payload) => {
      createdCount++;
      return payload;
    };

    const sepRes = createMockRes();
    await generateBills({
      user: { userId: 'admin-1', societyId: 1, role: 'ADMIN' },
      body: { month: 9, year: 2026, overrideAmount: 3000 },
    }, sepRes);
    assert.strictEqual(sepRes.statusCode, 201);
    assert.strictEqual(sepRes.body.success, true);
    assert.strictEqual(createdCount, 1);
    console.log('✅ PASS 3: Allowed bill generation for registration month (September 2026).');

    // 4. Reject regenerating September 2026 when already generated
    MaintenanceBill.count = async () => 1;
    const dupRes = createMockRes();
    await generateBills({
      user: { userId: 'admin-1', societyId: 1, role: 'ADMIN' },
      body: { month: 9, year: 2026, overrideAmount: 3000 },
    }, dupRes);
    assert.strictEqual(dupRes.statusCode, 409);
    assert.strictEqual(dupRes.body.success, false);
    assert(dupRes.body.message.includes('already been generated'), `Expected duplicate message, got: ${dupRes.body.message}`);
    console.log('✅ PASS 4: Prevented regenerating September 2026 bills:', dupRes.body.message);

    // 5. listBills returns billingMeta with registrationMonth/Year and generatedMonths
    MaintenanceBill.findAll = async () => [
      {
        id: 'bill-1',
        flatId: 'flat-1',
        month: 9,
        year: 2026,
        baseAmount: 3000,
        totalAmount: 3000,
        status: 'PENDING',
        toJSON() {
          return {
            id: this.id,
            flatId: this.flatId,
            month: this.month,
            year: this.year,
            baseAmount: this.baseAmount,
            totalAmount: this.totalAmount,
            status: this.status,
            breakdown: [],
          };
        },
      },
    ];
    const listRes = createMockRes();
    await listBills({
      user: { userId: 'admin-1', societyId: 1, role: 'ADMIN' },
      query: {},
    }, listRes);
    assert.strictEqual(listRes.statusCode, 200);
    assert.strictEqual(listRes.body.billingMeta.registrationMonth, 9);
    assert.strictEqual(listRes.body.billingMeta.registrationYear, 2026);
    assert.deepStrictEqual(listRes.body.billingMeta.generatedMonths, [{ month: 9, year: 2026 }]);
    console.log('✅ PASS 5: listBills returned billingMeta with registration window & generatedMonths.');

    console.log('\n🎉 ALL BILL GENERATION RULES TESTS PASSED!');
    process.exit(0);
  } catch (err) {
    console.error('❌ TEST FAILED:', err);
    process.exit(1);
  } finally {
    Society.findByPk = origSocietyFindByPk;
    User.findByPk = origUserFindByPk;
    MaintenanceBill.count = origBillCount;
    MaintenanceBill.findOne = origBillFindOne;
    MaintenanceBill.create = origBillCreate;
    MaintenanceBill.findAll = origBillFindAll;
    Flat.findAll = origFlatFindAll;
  }
}

runTests();
