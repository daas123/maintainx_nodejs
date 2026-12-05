process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://user:pass@localhost:5432/maintainx';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret1234567890';
const { User, Flat } = require('../models');

async function testResidentValidation() {
  console.log('🧪 Testing Resident Account & OTP Auth Rules...\n');

  // Test 1: Resident with NO societyId and NO flatId -> allowed for OTP-authenticated users pre-flat onboarding
  try {
    const user1 = User.build({
      name: 'Test Resident 1',
      email: 'res1@test.com',
      password: 'hash',
      role: 'OWNER',
      societyId: null,
      flatId: null,
    });
    await user1.validate();
    console.log('✅ PASS: Resident without societyId/flatId allowed for OTP pre-flat onboarding.');
  } catch (err) {
    console.error('❌ FAIL: Resident without societyId/flatId was unexpectedly rejected:', err.message);
    process.exit(1);
  }

  // Test 2: Resident with BOTH societyId and flatId -> MUST PASS
  try {
    const user4 = User.build({
      name: 'Valid Resident',
      email: 'valid@test.com',
      password: 'hash',
      role: 'OWNER',
      societyId: 1,
      flatId: '00000000-0000-0000-0000-000000000001',
    });
    await user4.validate();
    console.log('✅ PASS: Valid resident with flatId & societyId passed validation successfully.');
  } catch (err) {
    console.error('❌ FAIL: Valid resident failed validation:', err.message);
    process.exit(1);
  }

  // Test 3: Admin role without flatId -> MUST PASS (Admins manage building without flat requirement)
  try {
    const adminUser = User.build({
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'hash',
      role: 'ADMIN',
      societyId: 1,
      flatId: null,
    });
    await adminUser.validate();
    console.log('✅ PASS: Admin user without flatId passed validation as expected.');
  } catch (err) {
    console.error('❌ FAIL: Admin user failed validation:', err.message);
    process.exit(1);
  }

  // ─── Controller Level Tests ────────────────────────────────────────────────
  const { register, otpLogin } = require('../controllers/authController');

  console.log('\n🧪 Testing Auth Controller Endpoint Guards...');

  // Test 4: register endpoint without societyId
  let mockResStatus = 200;
  let mockResJson = {};
  const mockRes = {
    status(code) {
      mockResStatus = code;
      return {
        json(data) {
          mockResJson = data;
        }
      };
    },
    json(data) {
      mockResStatus = 200;
      mockResJson = data;
    }
  };

  await register({
    body: {
      name: 'Ghost Resident',
      email: 'ghost@example.com',
      password: 'password123',
      role: 'OWNER',
      flatNumber: '101'
      // societyId omitted!
    }
  }, mockRes);

  if (mockResStatus === 400 && mockResJson.success === false) {
    console.log('✅ PASS: register endpoint rejected resident without building:', mockResJson.message);
  } else {
    console.error('❌ FAIL: register endpoint accepted resident without building!', mockResStatus, mockResJson);
    process.exit(1);
  }

  // Test 5: register endpoint without flatNumber
  mockResStatus = 200;
  mockResJson = {};
  await register({
    body: {
      name: 'Ghost Resident',
      email: 'ghost2@example.com',
      password: 'password123',
      role: 'OWNER',
      societyId: 1,
      // flatNumber omitted!
    }
  }, mockRes);

  if (mockResStatus === 400 && mockResJson.success === false) {
    console.log('✅ PASS: register endpoint rejected resident without flatNumber:', mockResJson.message);
  } else {
    console.error('❌ FAIL: register endpoint accepted resident without flatNumber!', mockResStatus, mockResJson);
    process.exit(1);
  }

  // Test 6: otpLogin with OTP != '0000' MUST FAIL (401) for any number
  mockResStatus = 200;
  mockResJson = {};
  await otpLogin({
    body: {
      phone: '9999900000',
      otp: '1234'
    }
  }, mockRes);

  if (mockResStatus === 401 && mockResJson.success === false) {
    console.log('✅ PASS: otpLogin rejected non-0000 OTP:', mockResJson.message);
  } else {
    console.error('❌ FAIL: otpLogin did not reject invalid OTP!', mockResStatus, mockResJson);
    process.exit(1);
  }

  // Test 7: otpLogin with OTP === '0000' MUST AUTHENTICATE any unregistered phone number
  const origUserFindOne = User.findOne;
  const origUserCreate = User.create;
  const origFlatFindAll = Flat.findAll;

  User.findOne = async () => null;
  Flat.findAll = async () => [];
  User.create = async (payload) => ({
    id: 'mock-user-uuid',
    ...payload,
    toJSON() {
      return { id: this.id, ...payload };
    }
  });

  mockResStatus = 200;
  mockResJson = {};
  await otpLogin({
    body: {
      phone: '9999900000',
      otp: '0000'
    }
  }, mockRes);

  User.findOne = origUserFindOne;
  User.create = origUserCreate;
  Flat.findAll = origFlatFindAll;

  if (mockResStatus === 200 && mockResJson.success === true && mockResJson.data?.token && mockResJson.data?.user?.phone === '9999900000') {
    console.log('✅ PASS: otpLogin authenticated arbitrary phone number with OTP 0000.');
  } else {
    console.error('❌ FAIL: otpLogin did not authenticate arbitrary phone number with OTP 0000!', mockResStatus, mockResJson);
    process.exit(1);
  }

  console.log('\n🎉 ALL AUTH & VALIDATION TESTS PASSED PERFECTLY!');
  process.exit(0);
}

testResidentValidation();
