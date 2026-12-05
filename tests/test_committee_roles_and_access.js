process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://user:pass@localhost:5432/maintainx';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'testsecret1234567890';
const assert = require('assert');
const { Flat, User, UserFlat } = require('../models');
const {
  getSocietyCommittee,
  getAdminCommitteeFlats,
  updateFlatCommitteeRole,
  toggleFlatAdminAccess,
} = require('../controllers/committeeController');
const { requireAdmin } = require('../middleware/roleCheck');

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
  console.log('🧪 Testing Society Committee Roles & Building Admin Access Management...\n');

  // Stub model methods cleanly for isolated unit testing
  const origFlatFindAll = Flat.findAll;
  const origFlatFindByPk = Flat.findByPk;
  const origFlatCount = Flat.count;
  const origFlatUpdate = Flat.update;
  const origUserFindByPk = User.findByPk;
  const origUserFindAll = User.findAll;
  const origUserCount = User.count;
  const origUserUpdate = User.update;
  const origUserFlatFindAll = UserFlat.findAll;
  const origUserFlatFindOne = UserFlat.findOne;

  try {
    const flatsState = [
      {
        id: 'flat-101',
        societyId: 10,
        wing: 'A',
        flatNumber: '101',
        floor: 1,
        type: 'FLAT',
        committeeRole: 'CHAIRMAN',
        isBuildingAdmin: true,
        isActive: true,
        ownerName: 'Ramesh Verma',
        ownerPhone: '9000000001',
        owner: { id: 'u1', name: 'Ramesh Verma', email: 'ramesh@test.com', phone: '9000000001', role: 'ADMIN' },
        flatUsers: [{ id: 1, userId: 'u1', role: 'OWNER', user: { id: 'u1', name: 'Ramesh Verma', phone: '9000000001', email: 'ramesh@test.com', role: 'ADMIN' } }],
        toJSON() { return { ...this }; },
        async save() { return this; },
      },
      {
        id: 'flat-102',
        societyId: 10,
        wing: 'A',
        flatNumber: '102',
        floor: 1,
        type: 'FLAT',
        committeeRole: 'TREASURER',
        isBuildingAdmin: true,
        isActive: true,
        ownerName: 'Suresh Iyer',
        ownerPhone: '9000000002',
        owner: { id: 'u2', name: 'Suresh Iyer', email: 'suresh@test.com', phone: '9000000002', role: 'ADMIN' },
        flatUsers: [{ id: 2, userId: 'u2', role: 'OWNER', user: { id: 'u2', name: 'Suresh Iyer', phone: '9000000002', email: 'suresh@test.com', role: 'ADMIN' } }],
        toJSON() { return { ...this }; },
        async save() { return this; },
      },
      {
        id: 'flat-103',
        societyId: 10,
        wing: 'A',
        flatNumber: '103',
        floor: 1,
        type: 'FLAT',
        committeeRole: 'SOCIETY_MEMBER',
        isBuildingAdmin: false,
        isActive: true,
        ownerName: 'Priya Nair',
        ownerPhone: '9000000003',
        owner: { id: 'u3', name: 'Priya Nair', email: 'priya@test.com', phone: '9000000003', role: 'OWNER' },
        flatUsers: [{ id: 3, userId: 'u3', role: 'OWNER', user: { id: 'u3', name: 'Priya Nair', phone: '9000000003', email: 'priya@test.com', role: 'OWNER' } }],
        toJSON() { return { ...this }; },
        async save() { return this; },
      },
    ];

    const usersState = {
      u1: { id: 'u1', role: 'ADMIN', isActive: true, societyId: 10 },
      u2: { id: 'u2', role: 'ADMIN', isActive: true, societyId: 10 },
      u3: { id: 'u3', role: 'OWNER', isActive: true, societyId: 10 },
    };

    Flat.findAll = async () => flatsState;
    Flat.findByPk = async (id) => flatsState.find((f) => f.id === id) || null;
    Flat.count = async ({ where }) => {
      return flatsState.filter((f) => {
        if (where.societyId && f.societyId !== where.societyId) return false;
        if (where.isBuildingAdmin !== undefined && f.isBuildingAdmin !== where.isBuildingAdmin) return false;
        if (where.id && typeof where.id === 'object') {
          const excluded = Object.getOwnPropertySymbols(where.id).map((s) => where.id[s]);
          if (excluded.includes(f.id)) return false;
        }
        return true;
      }).length;
    };
    Flat.update = async (values, { where }) => {
      flatsState.forEach((f) => {
        if (f.societyId === where.societyId && f.committeeRole === where.committeeRole) {
          const excluded = where.id && typeof where.id === 'object'
            ? Object.getOwnPropertySymbols(where.id).map((s) => where.id[s])
            : [];
          if (!excluded.includes(f.id)) {
            Object.assign(f, values);
          }
        }
      });
    };

    User.findByPk = async (id) => usersState[id] || null;
    User.findAll = async () => [];
    User.count = async () => 0;
    User.update = async (values, { where }) => {
      const ids = Array.isArray(where.id) ? where.id : [where.id];
      ids.forEach((id) => {
        if (usersState[id]) {
          if (!where.role || usersState[id].role === where.role) {
            usersState[id].role = values.role;
          }
        }
      });
    };

    UserFlat.findAll = async ({ where }) => {
      const flat = flatsState.find((f) => f.id === where.flatId);
      return flat ? flat.flatUsers : [];
    };
    UserFlat.findOne = async () => null;

    // Test 1: getSocietyCommittee returns sorted office bearers & canManageCommittee
    const res1 = createMockRes();
    await getSocietyCommittee({ user: { userId: 'u1', societyId: 10, role: 'ADMIN' } }, res1);
    assert.strictEqual(res1.statusCode, 200);
    assert.strictEqual(res1.payload.success, true);
    assert.strictEqual(res1.payload.canManageCommittee, true);
    assert.strictEqual(res1.payload.summary.chairman.flatNumber, '101');
    assert.strictEqual(res1.payload.summary.treasurer.flatNumber, '102');
    console.log('✅ PASS 1: getSocietyCommittee returned sorted office bearers and summary.');

    // Test 2: Promote Flat 103 to SECRETARY with Admin Access & verify User role synced
    const res2 = createMockRes();
    await updateFlatCommitteeRole(
      {
        params: { flatId: 'flat-103' },
        body: { committeeRole: 'SECRETARY', isBuildingAdmin: true, replaceExisting: true },
        user: { userId: 'u1', societyId: 10, role: 'ADMIN' },
      },
      res2
    );
    assert.strictEqual(res2.statusCode, 200);
    assert.strictEqual(res2.payload.data.committeeRole, 'SECRETARY');
    assert.strictEqual(res2.payload.data.isBuildingAdmin, true);
    assert.strictEqual(usersState.u3.role, 'ADMIN');
    console.log('✅ PASS 2: Flat 103 promoted to SECRETARY with Building Admin access (User.role -> ADMIN).');

    // Test 3: Secretary removes Admin Access from Treasurer (Flat 102)
    const res3 = createMockRes();
    await toggleFlatAdminAccess(
      {
        params: { flatId: 'flat-102' },
        body: { isBuildingAdmin: false },
        user: { userId: 'u3', societyId: 10, role: 'ADMIN' },
      },
      res3
    );
    assert.strictEqual(res3.statusCode, 200);
    assert.strictEqual(res3.payload.data.isBuildingAdmin, false);
    assert.strictEqual(usersState.u2.role, 'OWNER');
    console.log('✅ PASS 3: Admin access revoked from Treasurer (Flat 102) and User.role demoted to OWNER.');

    // Test 4: requireAdmin immediately blocks revoked Treasurer even with old JWT role='ADMIN'
    const res4 = createMockRes();
    let nextCalled = false;
    await requireAdmin(
      { user: { userId: 'u2', societyId: 10, role: 'ADMIN' } },
      res4,
      () => { nextCalled = true; }
    );
    assert.strictEqual(nextCalled, false);
    assert.strictEqual(res4.statusCode, 403);
    console.log('✅ PASS 4: requireAdmin immediately blocked revoked Treasurer using fresh DB role.');

    // Test 5: Prevent removing the very last Building Admin in society
    await toggleFlatAdminAccess(
      { params: { flatId: 'flat-103' }, body: { isBuildingAdmin: false }, user: { userId: 'u1', societyId: 10, role: 'ADMIN' } },
      createMockRes()
    );
    const res5 = createMockRes();
    await toggleFlatAdminAccess(
      { params: { flatId: 'flat-101' }, body: { isBuildingAdmin: false }, user: { userId: 'u1', societyId: 10, role: 'ADMIN' } },
      res5
    );
    assert.strictEqual(res5.statusCode, 400);
    console.log('✅ PASS 5: Guard prevented removing the last Building Admin in the society.');

    // Test 6: getAdminCommitteeFlats returns all flats
    const res6 = createMockRes();
    await getAdminCommitteeFlats({ user: { userId: 'u1', societyId: 10, role: 'ADMIN' } }, res6);
    assert.strictEqual(res6.statusCode, 200);
    assert.strictEqual(res6.payload.data.length, 3);
    console.log('✅ PASS 6: getAdminCommitteeFlats returned all society flats for management.');

    console.log('\n🎉 ALL COMMITTEE ROLES & ADMIN ACCESS TESTS PASSED!');
  } finally {
    Flat.findAll = origFlatFindAll;
    Flat.findByPk = origFlatFindByPk;
    Flat.count = origFlatCount;
    Flat.update = origFlatUpdate;
    User.findByPk = origUserFindByPk;
    User.findAll = origUserFindAll;
    User.count = origUserCount;
    User.update = origUserUpdate;
    UserFlat.findAll = origUserFlatFindAll;
    UserFlat.findOne = origUserFlatFindOne;
  }
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
