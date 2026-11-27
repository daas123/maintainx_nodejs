process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://user:pass@localhost:5432/maintainx';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret1234567890';
const { User, Flat, UserFlat, MaintenanceBill, Society, sequelize } = require('../models');

async function testFlatUniquenessAndAccounts() {
  console.log('🧪 Testing Flat Uniqueness & Multi-Account Management Rules...\n');

  // Test 1: Flat model hooks trim flatNumber and default wing to 'Main'
  const flat1 = Flat.build({
    societyId: 1,
    flatNumber: '  101  ',
    wing: '   ',
    floor: 1,
  });
  await flat1.validate().catch(() => {});
  if (flat1.flatNumber === '101' && flat1.wing === 'Main') {
    console.log('✅ PASS 1: Flat flatNumber trimmed to "101" and empty wing normalized to "Main".');
  } else {
    console.error('❌ FAIL 1: Flat normalization failed:', flat1.flatNumber, flat1.wing);
    process.exit(1);
  }

  // Test 2: Flat model custom validation prevents duplicate flat in same wing
  const origFindOne = Flat.findOne;
  Flat.findOne = async ({ where }) => {
    if (where.flatNumber === '101' && where.wing === 'Wing A' && where.societyId === 1) {
      return { id: 'existing-flat-uuid', flatNumber: '101', wing: 'Wing A' };
    }
    return null;
  };

  try {
    const duplicateFlat = Flat.build({
      societyId: 1,
      flatNumber: '101',
      wing: 'Wing A',
      floor: 1,
    });
    await duplicateFlat.validate();
    console.error('❌ FAIL 2: Duplicate flat in same wing passed validation!');
    process.exit(1);
  } catch (err) {
    console.log('✅ PASS 2: Duplicate flat in same wing rejected:', err.message);
  } finally {
    Flat.findOne = origFindOne;
  }

  // Test 3: Test createFlat controller returns 409 conflict when flat exists in same wing
  const { createFlat, listFlats, getFlatAccounts } = require('../controllers/flatController');
  Flat.findOne = async () => ({ id: 'existing-101', flatNumber: '101', wing: 'A' });

  let statusCode = 0;
  let responseBody = {};
  const mockReq = {
    user: { societyId: 1, role: 'ADMIN' },
    body: { flatNumber: '101', wing: 'A' },
  };
  const mockRes = {
    status: (code) => {
      statusCode = code;
      return {
        json: (data) => {
          responseBody = data;
        },
      };
    },
    json: (data) => {
      responseBody = data;
    },
  };

  await createFlat(mockReq, mockRes);
  if (statusCode === 409 && responseBody.success === false) {
    console.log('✅ PASS 3: createFlat controller returned 409 Conflict for duplicate flat in same wing:', responseBody.message);
  } else {
    console.error('❌ FAIL 3: createFlat did not return 409:', statusCode, responseBody);
    process.exit(1);
  }

  // Test 4: Registration of second person on same flat requires Admin Approval
  const { register } = require('../controllers/authController');
  Society.findByPk = async () => ({ id: 1, name: 'Green Valley Society', adminCode: 'ADMIN123' });
  User.findOne = async () => null; // email not registered
  Flat.findOne = async () => ({
    id: 'flat-101-uuid',
    societyId: 1,
    flatNumber: '101',
    wing: 'A',
    isActive: true,
    maxAccounts: 5,
    ownerName: 'Rahul Verma (Primary)',
    ownerPhone: '9876500001',
    registrationSource: 'APP_SELF',
    update: async () => {},
  });

  // Mock UserFlat.findAll returning an existing approved user for this flat
  UserFlat.findAll = async ({ where }) => {
    if (where.flatId === 'flat-101-uuid' && where.status === 'APPROVED') {
      return [{
        id: 'uf-1',
        userId: 'user-primary-uuid',
        flatId: 'flat-101-uuid',
        role: 'OWNER',
        status: 'APPROVED',
        user: { id: 'user-primary-uuid', name: 'Rahul Verma', phone: '9876500001' },
      }];
    }
    return [];
  };

  let createdUserFlat = null;
  UserFlat.create = async (data) => {
    createdUserFlat = data;
    return { id: 'uf-secondary-uuid', ...data };
  };

  User.create = async (userData) => {
    return {
      id: 'user-secondary-uuid',
      ...userData,
      toJSON: () => ({ id: 'user-secondary-uuid', ...userData }),
    };
  };

  statusCode = 0;
  responseBody = {};
  const mockRegReq = {
    body: {
      name: 'Priya Sen (Applicant)',
      email: 'priya@test.com',
      password: 'password123',
      phone: '9876500002',
      societyId: 1,
      flatNumber: '101',
      wing: 'A',
      role: 'RESIDENT',
    },
  };

  await register(mockRegReq, mockRes);

  if (statusCode === 201 && responseBody.requiresApproval === true && responseBody.approvalStatus === 'PENDING') {
    console.log('✅ PASS 4: Secondary resident registration on occupied flat requires Admin Approval:');
    console.log('         Message:', responseBody.message);
    console.log('         UserFlat status created:', createdUserFlat?.status, '| Notes:', createdUserFlat?.notes);
  } else {
    console.error('❌ FAIL 4: Secondary registration did not require approval:', statusCode, responseBody);
    process.exit(1);
  }

  // Test 5: Verify getFlatAccounts controller returns account count and details
  Flat.findByPk = async () => ({
    id: 'flat-101-uuid',
    flatNumber: '101',
    wing: 'A',
    floor: 1,
    maxAccounts: 5,
    societyId: 1,
    toJSON: () => ({
      id: 'flat-101-uuid',
      flatNumber: '101',
      wing: 'A',
      floor: 1,
      maxAccounts: 5,
      flatUsers: [
        {
          id: 'uf-1',
          role: 'OWNER',
          status: 'APPROVED',
          user: { id: 'u1', name: 'Rahul Verma', phone: '9876500001', email: 'rahul@test.com' },
        },
        {
          id: 'uf-2',
          role: 'RESIDENT',
          status: 'PENDING',
          notes: 'Secondary account request',
          user: { id: 'u2', name: 'Priya Sen', phone: '9876500002', email: 'priya@test.com' },
        },
      ],
    }),
  });

  statusCode = 0;
  responseBody = {};
  await getFlatAccounts({ params: { id: 'flat-101-uuid' }, user: { societyId: 1, role: 'ADMIN' } }, mockRes);

  if (responseBody.success === true && responseBody.data.accountsCount === 2 && responseBody.data.activeAccountsCount === 1 && responseBody.data.pendingAccountsCount === 1) {
    console.log('✅ PASS 5: getFlatAccounts returned correct account counts: 2 total, 1 active, 1 pending.');
  } else {
    console.error('❌ FAIL 5: getFlatAccounts returned invalid data:', responseBody);
    process.exit(1);
  }

  // Test 6: Verify Single Collection Entry per flat in listBills
  const { listBills } = require('../controllers/billController');
  MaintenanceBill.findAll = async () => [
    {
      id: 'bill-1',
      flatId: 'flat-101-uuid',
      month: 11,
      year: 2026,
      baseAmount: 3000,
      totalAmount: 3000,
      status: 'PAID',
      toJSON: () => ({ id: 'bill-1', flatId: 'flat-101-uuid', month: 11, year: 2026, totalAmount: 3000, status: 'PAID' }),
    },
    // Simulate duplicate bill for same flat
    {
      id: 'bill-2-duplicate',
      flatId: 'flat-101-uuid',
      month: 11,
      year: 2026,
      baseAmount: 3000,
      totalAmount: 3000,
      status: 'PAID',
      toJSON: () => ({ id: 'bill-2-duplicate', flatId: 'flat-101-uuid', month: 11, year: 2026, totalAmount: 3000, status: 'PAID' }),
    },
    {
      id: 'bill-3',
      flatId: 'flat-102-uuid',
      month: 11,
      year: 2026,
      baseAmount: 3000,
      totalAmount: 3000,
      status: 'PENDING',
      toJSON: () => ({ id: 'bill-3', flatId: 'flat-102-uuid', month: 11, year: 2026, totalAmount: 3000, status: 'PENDING' }),
    },
  ];

  statusCode = 0;
  responseBody = {};
  await listBills({ query: { month: '11', year: '2026' }, user: { societyId: 1, role: 'ADMIN' } }, mockRes);

  if (responseBody.success === true && responseBody.data.length === 2) {
    console.log('✅ PASS 6: listBills deduplicated bills: exactly 1 collection entry per flat for the billing month.');
  } else {
    console.error('❌ FAIL 6: listBills did not ensure 1 collection entry per flat:', responseBody);
    process.exit(1);
  }

  console.log('\n🎉 ALL FLAT UNIQUENESS & MULTI-ACCOUNT MANAGEMENT BACKEND TESTS PASSED!');
}

testFlatUniquenessAndAccounts().catch(e => {
  console.error('Test execution error:', e);
  process.exit(1);
});
