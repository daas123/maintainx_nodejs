const assert = require('assert');
const {
  normalizePhone,
  syncFlatOwnerPhoneSideEffects,
} = require('../services/flatApprovalService');
const { syncFlatAdminUsers } = require('../services/committeeService');
const { addFlatAccount, updateFlatAccountsLimit } = require('../controllers/flatController');
const { getMe, getMyFlats } = require('../controllers/authController');
const { Flat, MaintenanceBill, User, UserFlat } = require('../models');

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

async function runTests() {
  // 1. normalizePhone strips formatting and +91 prefix to last 10 digits
  assert.strictEqual(normalizePhone(' +91 80807-42420 '), '8080742420');
  assert.strictEqual(normalizePhone('08080742420'), '8080742420');
  assert.strictEqual(normalizePhone('8080742420'), '8080742420');
  assert.strictEqual(normalizePhone('   '), null);
  console.log('✅ PASS 1: normalizePhone normalizes +91/leading-0/spaced numbers.');

  // Save original methods
  const origUserFindOne = User.findOne;
  const origUserFindAll = User.findAll;
  const origUserUpdate = User.update;
  const origUserCreate = User.create;
  const origUFFindAll = UserFlat.findAll;
  const origUFFindOne = UserFlat.findOne;
  const origUFCount = UserFlat.count;
  const origUFCreate = UserFlat.create;
  const origUFFindOrCreate = UserFlat.findOrCreate;
  const origUFUpdate = UserFlat.update;
  const origUserFindByPk = User.findByPk;
  const origFlatFindByPk = Flat.findByPk;
  const origFlatFindAll = Flat.findAll;
  const origBillFindAll = MaintenanceBill.findAll;

  try {
    // 2. syncFlatOwnerPhoneSideEffects matches owner across societies (no societyId lock)
    let queriedWhere = null;
    User.findOne = async ({ where }) => {
      queriedWhere = where;
      return null;
    };
    UserFlat.update = async () => [0];
    await syncFlatOwnerPhoneSideEffects({
      flat: { id: 'flat-2', societyId: 9, update: async () => {} },
      ownerName: 'Multi Building Owner',
      ownerPhone: '+91 8080742420',
    });
    assert.strictEqual(queriedWhere.phone, '8080742420');
    assert.strictEqual(queriedWhere.societyId, undefined);
    console.log('✅ PASS 2: syncFlatOwnerPhoneSideEffects matches owners across societies.');

    // 3. syncFlatAdminUsers filters for APPROVED mappings (never PENDING/REJECTED applicants)
    let queriedFlatUsersWhere = null;
    UserFlat.findAll = async ({ where }) => {
      queriedFlatUsersWhere = where;
      return [{ userId: 'u-owner', status: 'APPROVED', isPrimaryOwner: true, role: 'OWNER' }];
    };
    User.findAll = async () => [];
    let updatedTargetIds = null;
    User.update = async (_payload, { where }) => {
      updatedTargetIds = where.id;
      return [1];
    };
    await syncFlatAdminUsers({
      id: 'flat-1',
      societyId: 1,
      ownerPhone: null,
      isBuildingAdmin: true,
    });
    assert.strictEqual(queriedFlatUsersWhere.status, 'APPROVED');
    assert.deepStrictEqual(updatedTargetIds, ['u-owner']);
    console.log('✅ PASS 3: syncFlatAdminUsers restricts admin promotion to APPROVED owners.');

    // 4. addFlatAccount links secondary member (isPrimaryOwner: false) without altering Flat.ownerPhone
    let flatUpdated = false;
    Flat.findByPk = async () => ({
      id: 'flat-101',
      societyId: 6,
      flatNumber: '101',
      wing: 'A',
      ownerPhone: '8080742420',
      maxAccounts: 5,
      update: async (payload) => {
        flatUpdated = true;
        assert.strictEqual(payload.ownerPhone, undefined);
        assert.strictEqual(payload.ownerName, undefined);
      },
    });
    UserFlat.count = async () => 1;
    User.findOne = async () => ({
      id: 'u-sec',
      name: 'Family Member',
      phone: '9911223344',
      flatId: 'flat-101',
    });
    UserFlat.findOne = async () => null;
    let createdUF = null;
    UserFlat.create = async (payload) => {
      createdUF = payload;
      return { id: 'uf-new', ...payload };
    };
    const resAdd = makeRes();
    await addFlatAccount(
      {
        params: { id: 'flat-101' },
        user: { societyId: 6, userId: 'admin-1' },
        body: { name: 'Family Member', phone: '+91 9911223344', role: 'RESIDENT' },
      },
      resAdd
    );
    assert.strictEqual(resAdd.statusCode, 201);
    assert.strictEqual(createdUF.isPrimaryOwner, false);
    assert.strictEqual(createdUF.role, 'RESIDENT');
    assert.strictEqual(flatUpdated, true);
    console.log('✅ PASS 4: addFlatAccount links secondary resident without overwriting Flat.ownerPhone.');

    // 5. updateFlatAccountsLimit blocks lowering maxAccounts below active approved accounts count
    Flat.findByPk = async () => ({ id: 'flat-101', societyId: 6, flatNumber: '101', wing: 'A' });
    UserFlat.count = async () => 3;
    const resMax = makeRes();
    await updateFlatAccountsLimit(
      { params: { id: 'flat-101' }, user: { societyId: 6 }, body: { maxAccounts: 2 } },
      resMax
    );
    assert.strictEqual(resMax.statusCode, 400);
    console.log('✅ PASS 5: updateFlatAccountsLimit prevents setting maxAccounts below active count.');

    // 6. getMyFlats discovers and prioritizes multiple Admin buildings across societies
    const multiAdminUser = {
      id: 'user-8080',
      name: 'saad',
      phone: '8080742420',
      role: 'OWNER',
      societyId: 5,
      flatId: 'flat-pearl-304',
      toJSON() { return { ...this }; },
    };
    User.findByPk = async () => multiAdminUser;
    Flat.findAll = async () => [
      { id: 'flat-pearl-304', societyId: 5, ownerPhone: '+91 8080742420', isBuildingAdmin: false, isAppRegistered: true, update: async () => {} },
      { id: 'flat-almena-701', societyId: 6, ownerPhone: '8080742420', isBuildingAdmin: true, isAppRegistered: true, update: async () => {} },
      { id: 'flat-sunshine-101', societyId: 7, ownerPhone: '08080742420', isBuildingAdmin: true, isAppRegistered: true, update: async () => {} },
    ];
    UserFlat.findOrCreate = async () => [{ status: 'APPROVED', isPrimaryOwner: true, save: async () => {} }, false];
    UserFlat.findAll = async () => [
      {
        flatId: 'flat-pearl-304',
        societyId: 5,
        status: 'APPROVED',
        role: 'OWNER',
        isPrimaryOwner: true,
        flat: { id: 'flat-pearl-304', flatNumber: '304', wing: 'A', ownerPhone: '8080742420', isBuildingAdmin: false, committeeRole: 'SOCIETY_MEMBER' },
        society: { id: 5, name: 'Pearl aosis', buildingCode: 'PEA257', city: 'Mumbai', address: 'A-304' },
      },
      {
        flatId: 'flat-almena-701',
        societyId: 6,
        status: 'APPROVED',
        role: 'OWNER',
        isPrimaryOwner: true,
        flat: { id: 'flat-almena-701', flatNumber: 'S-701', wing: 'A', ownerPhone: '8080742420', isBuildingAdmin: true, committeeRole: 'COMMITTEE_MEMBER' },
        society: { id: 6, name: 'al meena apt', buildingCode: 'ALM193', city: 'Mumbai', address: 'A-304' },
      },
      {
        flatId: 'flat-sunshine-101',
        societyId: 7,
        status: 'APPROVED',
        role: 'OWNER',
        isPrimaryOwner: true,
        flat: { id: 'flat-sunshine-101', flatNumber: '101', wing: 'B', ownerPhone: '08080742420', isBuildingAdmin: true, committeeRole: 'CHAIRMAN' },
        society: { id: 7, name: 'Sunshine Towers', buildingCode: 'SUN101', city: 'Pune', address: 'MG Road' },
      },
    ];
    UserFlat.count = async () => 0;
    MaintenanceBill.findAll = async () => [];

    const resMyFlats = makeRes();
    await getMyFlats({ user: { userId: 'user-8080' } }, resMyFlats);
    assert.strictEqual(resMyFlats.body.success, true);
    assert.strictEqual(resMyFlats.body.adminBuildings.length, 2);
    assert.strictEqual(resMyFlats.body.data[0].flatId, 'flat-pearl-304'); // Active flat first
    assert.strictEqual(resMyFlats.body.data[1].buildingName, 'al meena apt'); // Admin buildings prioritized before non-active resident flats
    assert.strictEqual(resMyFlats.body.data[1].isBuildingAdmin, true);
    assert.strictEqual(resMyFlats.body.data[2].buildingName, 'Sunshine Towers');
    assert.strictEqual(resMyFlats.body.data[2].isBuildingAdmin, true);

    const resMe = makeRes();
    await getMe({ user: { userId: 'user-8080' } }, resMe);
    assert.strictEqual(resMe.body.hasAnyAdminAccess, true);
    assert.strictEqual(resMe.body.adminBuildings.length, 2);
    console.log('✅ PASS 6: Multi-building admin discovery, sorting, and hasAnyAdminAccess verified.');
  } finally {
    User.findByPk = origUserFindByPk;
    User.findOne = origUserFindOne;
    User.findAll = origUserFindAll;
    User.update = origUserUpdate;
    User.create = origUserCreate;
    UserFlat.findAll = origUFFindAll;
    UserFlat.findOne = origUFFindOne;
    UserFlat.count = origUFCount;
    UserFlat.create = origUFCreate;
    UserFlat.findOrCreate = origUFFindOrCreate;
    UserFlat.update = origUFUpdate;
    Flat.findByPk = origFlatFindByPk;
    Flat.findAll = origFlatFindAll;
    MaintenanceBill.findAll = origBillFindAll;
  }
}

runTests().catch((err) => {
  console.error('❌ Test failure:', err);
  process.exit(1);
});
