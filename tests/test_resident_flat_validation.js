process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://user:pass@localhost:5432/maintainx';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret1234567890';
const { User } = require('../models');

async function testResidentValidation() {
  console.log('🧪 Testing Resident Account Validation Rules...\n');

  // Test 1: Resident with NO societyId and NO flatId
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
    console.error('❌ FAIL: User with null societyId and flatId passed validation!');
    process.exit(1);
  } catch (err) {
    console.log('✅ PASS: Resident without societyId/flatId rejected:', err.message);
  }

  // Test 2: Resident with societyId but NO flatId
  try {
    const user2 = User.build({
      name: 'Test Resident 2',
      email: 'res2@test.com',
      password: 'hash',
      role: 'OWNER',
      societyId: 1,
      flatId: null,
    });
    await user2.validate();
    console.error('❌ FAIL: User with null flatId passed validation!');
    process.exit(1);
  } catch (err) {
    console.log('✅ PASS: Resident without flatId rejected:', err.message);
  }

  // Test 3: Resident with flatId but NO societyId
  try {
    const user3 = User.build({
      name: 'Test Resident 3',
      email: 'res3@test.com',
      password: 'hash',
      role: 'OWNER',
      societyId: null,
      flatId: '00000000-0000-0000-0000-000000000001',
    });
    await user3.validate();
    console.error('❌ FAIL: User with null societyId passed validation!');
    process.exit(1);
  } catch (err) {
    console.log('✅ PASS: Resident without societyId rejected:', err.message);
  }

  // Test 4: Resident with BOTH societyId and flatId -> MUST PASS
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

  // Test 5: Admin role without flatId -> MUST PASS (Admins manage building without flat requirement)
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

  // ─── Test 6 & 7: Controller Level Tests ────────────────────────────────────
  const { register, otpLogin } = require('../controllers/authController');

  console.log('\n🧪 Testing Auth Controller Endpoint Guards...');

  // Test 6: register endpoint without societyId
  let mockResStatus = 0;
  let mockResJson = {};
  const mockRes = {
    status(code) {
      mockResStatus = code;
      return {
        json(data) {
          mockResJson = data;
        }
      };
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

  // Test 7: register endpoint without flatNumber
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

  // Test 8: otpLogin endpoint without flatNumber for unregistered phone
  // Mock User.findOne to return null (unregistered)
  const origFindOne = User.findOne;
  User.findOne = async () => null;

  await otpLogin({
    body: {
      phone: '9999900000',
      otp: '0000'
      // flatNumber and building omitted!
    }
  }, mockRes);

  User.findOne = origFindOne; // Restore

  if (mockResStatus === 400 && mockResJson.isUnregistered === true && mockResJson.success === false) {
    console.log('✅ PASS: otpLogin endpoint strictly refused creating orphan resident account:', mockResJson.message);
  } else {
    console.error('❌ FAIL: otpLogin endpoint did not properly reject unregistered phone without flat/building!', mockResStatus, mockResJson);
    process.exit(1);
  }

  console.log('\n🎉 ALL RESIDENT ACCOUNT VALIDATION TESTS PASSED PERFECTLY!');
  process.exit(0);
}

testResidentValidation();
