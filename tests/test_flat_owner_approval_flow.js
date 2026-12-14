process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://user:pass@localhost:5432/maintainx';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret1234567890';

const assert = require('assert');
const { User, Flat, UserFlat, Society } = require('../models');
const {
  resolveJoinApprovalPolicy,
  isUserPrimaryOwner,
} = require('../services/flatApprovalService');
const {
  addFlat,
  getPendingRequests,
  approveRequest,
  getFlatPendingRequests,
  approveFlatMemberRequest,
  rejectFlatMemberRequest,
} = require('../controllers/authController');
const { updateFlatOwnerDetails } = require('../controllers/flatController');

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

async function runTests() {
  console.log('🧪 Testing Flat Owner vs Building Admin Approval Flow...\n');

  // 1. Policy unit tests
  const flatWithOwnerPhone = { id: 'f-1', ownerPhone: '9876500001' };
  const ownerPolicy = resolveJoinApprovalPolicy({
    flat: flatWithOwnerPhone,
    applicantPhone: '9876500001',
    approvedMappings: [],
  });
  assert.strictEqual(ownerPolicy.autoApproved, true);
  assert.strictEqual(ownerPolicy.status, 'APPROVED');
  assert.strictEqual(ownerPolicy.isPrimaryOwner, true);
  console.log('✅ PASS 1: Prefilled ownerPhone auto-approves as Primary Owner.');

  const memberPolicy = resolveJoinApprovalPolicy({
    flat: flatWithOwnerPhone,
    applicantPhone: '9876500002',
    approvedMappings: [],
  });
  assert.strictEqual(memberPolicy.autoApproved, false);
  assert.strictEqual(memberPolicy.status, 'PENDING');
  assert.strictEqual(memberPolicy.approvalTarget, 'FLAT_OWNER');
  assert.strictEqual(memberPolicy.isPrimaryOwner, false);
  console.log('✅ PASS 2: Additional user on flat with ownerPhone routes to FLAT_OWNER.');

  const flatWithoutOwner = { id: 'f-2', ownerPhone: null };
  const adminPolicy = resolveJoinApprovalPolicy({
    flat: flatWithoutOwner,
    applicantPhone: '9876500003',
    approvedMappings: [],
  });
  assert.strictEqual(adminPolicy.autoApproved, false);
  assert.strictEqual(adminPolicy.status, 'PENDING');
  assert.strictEqual(adminPolicy.approvalTarget, 'BUILDING_ADMIN');
  console.log('✅ PASS 3: Flat without ownerPhone & no approved owner routes to BUILDING_ADMIN.');

  // 2. Primary owner authorization check
  assert.strictEqual(
    isUserPrimaryOwner({
      user: { phone: '9876500001' },
      flat: flatWithOwnerPhone,
      mapping: { status: 'APPROVED', isPrimaryOwner: false },
    }),
    true
  );
  assert.strictEqual(
    isUserPrimaryOwner({
      user: { phone: '9876500002' },
      flat: flatWithOwnerPhone,
      mapping: { status: 'APPROVED', isPrimaryOwner: false },
    }),
    false
  );
  console.log('✅ PASS 4: Secondary member is NOT treated as Primary Owner approver.');

  // 3. Admin cannot approve a FLAT_OWNER request (403)
  UserFlat.findByPk = async () => ({
    id: 'req-flat-owner',
    societyId: 1,
    flatId: 'f-1',
    userId: 'u-2',
    status: 'PENDING',
    approvalTarget: 'FLAT_OWNER',
  });
  const resAdminBlocked = createMockRes();
  await approveRequest(
    { params: { userFlatId: 'req-flat-owner' }, user: { userId: 'admin-1', societyId: 1, role: 'ADMIN' } },
    resAdminBlocked
  );
  assert.strictEqual(resAdminBlocked.statusCode, 403);
  console.log('✅ PASS 5: Building Admin is blocked (403) from approving FLAT_OWNER requests.');

  // 4. getPendingRequests (Admin) queries strictly approvalTarget: BUILDING_ADMIN
  let capturedWhere = null;
  UserFlat.findAll = async ({ where }) => {
    capturedWhere = where;
    return [];
  };
  const resAdminPending = createMockRes();
  await getPendingRequests({ user: { societyId: 1, role: 'ADMIN' } }, resAdminPending);
  assert.strictEqual(capturedWhere.approvalTarget, 'BUILDING_ADMIN');
  assert.strictEqual(resAdminPending.body.success, true);
  console.log('✅ PASS 6: Admin getPendingRequests filters strictly for BUILDING_ADMIN target.');

  // 5. Primary Flat Owner approves member request, secondary member is blocked
  const savedMapping = {
    id: 'req-2',
    societyId: 1,
    flatId: 'f-1',
    userId: 'u-2',
    status: 'PENDING',
    approvalTarget: 'FLAT_OWNER',
    flat: { id: 'f-1', ownerPhone: '9876500001', maxAccounts: 5 },
    save: async function () { return this; },
  };
  UserFlat.findByPk = async () => savedMapping;
  UserFlat.count = async () => 1;
  User.findByPk = async (uid) => ({
    id: uid,
    phone: uid === 'u-owner' ? '9876500001' : '9876500002',
    flatId: uid === 'u-owner' ? 'f-1' : null,
    save: async function () { return this; },
  });
  UserFlat.findOne = async ({ where }) => ({
    userId: where.userId,
    flatId: where.flatId,
    status: 'APPROVED',
    isPrimaryOwner: where.userId === 'u-owner',
  });

  const resSecBlocked = createMockRes();
  await approveFlatMemberRequest(
    { params: { userFlatId: 'req-2' }, user: { userId: 'u-secondary' } },
    resSecBlocked
  );
  assert.strictEqual(resSecBlocked.statusCode, 403);

  const resOwnerApproved = createMockRes();
  await approveFlatMemberRequest(
    { params: { userFlatId: 'req-2' }, user: { userId: 'u-owner' } },
    resOwnerApproved
  );
  assert.strictEqual(resOwnerApproved.statusCode, 200);
  assert.strictEqual(savedMapping.status, 'APPROVED');
  assert.strictEqual(savedMapping.isPrimaryOwner, false);
  console.log('✅ PASS 7: Primary Flat Owner approved member request while secondary member got 403.');

  // 6. Building Admin updates flat owner details & phone via updateFlatOwnerDetails
  let updatedFlatPayload = null;
  Flat.findByPk = async () => ({
    id: 'f-2',
    societyId: 1,
    flatNumber: '202',
    wing: 'A',
    ownerName: null,
    ownerPhone: null,
    residentType: 'OWNER',
    isBuildingAdmin: false,
    update: async function (payload) {
      updatedFlatPayload = payload;
      Object.assign(this, payload);
      return this;
    },
  });
  User.findOne = async () => null;
  UserFlat.update = async () => [0];

  const resUpdateOwner = createMockRes();
  await updateFlatOwnerDetails(
    {
      params: { id: 'f-2' },
      body: { ownerName: 'Ramesh Nair', ownerPhone: '9820012345', residentType: 'OWNER' },
      user: { societyId: 1, role: 'ADMIN' },
    },
    resUpdateOwner
  );
  assert.strictEqual(resUpdateOwner.statusCode, 200);
  assert.strictEqual(updatedFlatPayload.ownerName, 'Ramesh Nair');
  assert.strictEqual(updatedFlatPayload.ownerPhone, '9820012345');
  console.log('✅ PASS 8: Building Admin updated flat owner name and phone cleanly.');

  // Sanity check unused imports referenced
  assert.ok(Society && addFlat && getFlatPendingRequests && rejectFlatMemberRequest);
  console.log('\n🎉 ALL FLAT OWNER APPROVAL & ADMIN OWNER UPDATE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
