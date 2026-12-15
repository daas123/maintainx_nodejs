const { Op } = require('sequelize');
const { Flat, User, UserFlat } = require('../models');

const VALID_COMMITTEE_ROLES = [
  'SOCIETY_MEMBER',
  'CHAIRMAN',
  'SECRETARY',
  'TREASURER',
  'COMMITTEE_MEMBER',
];

const KEY_OFFICE_BEARERS = ['CHAIRMAN', 'SECRETARY', 'TREASURER'];
const RECOMMENDED_MAX_CORE_MEMBERS = 13;

const ROLE_SORT_ORDER = {
  CHAIRMAN: 0,
  SECRETARY: 1,
  TREASURER: 2,
  COMMITTEE_MEMBER: 3,
  SOCIETY_MEMBER: 4,
};

/**
 * Synchronizes User.role ('ADMIN' or 'OWNER') for users linked to a flat
 * whenever its isBuildingAdmin status changes.
 */
const syncFlatAdminUsers = async (flat) => {
  const userFlats = await UserFlat.findAll({
    where: {
      flatId: flat.id,
      status: 'APPROVED',
    },
  });
  const eligibleMappings = userFlats.filter(
    (uf) => uf.isPrimaryOwner === true || uf.role === 'OWNER'
  );
  const userIds = (eligibleMappings.length > 0 ? eligibleMappings : userFlats)
    .map((uf) => uf.userId)
    .filter(Boolean);

  const matchedUsers = new Set(userIds);
  if (flat.ownerPhone) {
    const cleanPhone = String(flat.ownerPhone).trim();
    const digits = cleanPhone.replace(/\D/g, '');
    const normalizedPhone = digits.length >= 10 ? digits.slice(-10) : cleanPhone;
    const phoneUsers = await User.findAll({
      where: {
        phone: { [Op.in]: Array.from(new Set([cleanPhone, normalizedPhone])) },
      },
      attributes: ['id'],
    });
    phoneUsers.forEach((u) => matchedUsers.add(u.id));
  }

  const targetIds = Array.from(matchedUsers);
  if (targetIds.length === 0) return;

  if (flat.isBuildingAdmin) {
    await User.update(
      { role: 'ADMIN' },
      { where: { id: targetIds, societyId: flat.societyId }, validate: false }
    );
    return;
  }

  // Demote only if the user does not hold another Building Admin flat in the same society
  for (const uid of targetIds) {
    const otherAdminFlat = await UserFlat.findOne({
      where: { userId: uid, societyId: flat.societyId, flatId: { [Op.ne]: flat.id }, status: 'APPROVED' },
      include: [{ model: Flat, as: 'flat', where: { isBuildingAdmin: true }, required: true }],
    });
    if (!otherAdminFlat) {
      await User.update(
        { role: 'OWNER' },
        { where: { id: uid, societyId: flat.societyId, role: 'ADMIN' }, validate: false }
      );
    }
  }
};

/**
 * Checks whether revoking Building Admin access from `flat` would leave zero admins in the society.
 */
const wouldLeaveZeroAdmins = async (flat) => {
  const otherAdminFlatsCount = await Flat.count({
    where: {
      societyId: flat.societyId,
      id: { [Op.ne]: flat.id },
      isBuildingAdmin: true,
      isActive: true,
    },
  });
  if (otherAdminFlatsCount > 0) return false;

  // Also count standalone society admins without a flatId
  const standaloneAdminsCount = await User.count({
    where: {
      societyId: flat.societyId,
      role: 'ADMIN',
      flatId: null,
      isActive: true,
    },
  });
  return standaloneAdminsCount === 0;
};

/**
 * Builds formatted flat + committee member entries for a society.
 */
const getSocietyCommitteeFlats = async (societyId, { includeAllFlats = false } = {}) => {
  const where = { societyId, isActive: true };
  if (!includeAllFlats) {
    where[Op.or] = [
      { committeeRole: { [Op.ne]: 'SOCIETY_MEMBER' } },
      { isBuildingAdmin: true },
    ];
  }

  const flats = await Flat.findAll({
    where,
    include: [
      { model: User, as: 'owner', attributes: ['id', 'name', 'email', 'phone', 'role'] },
      {
        model: UserFlat,
        as: 'flatUsers',
        where: { status: 'APPROVED' },
        required: false,
        include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email', 'phone', 'role'] }],
      },
    ],
  });

  const formatted = flats.map((flat) => {
    const f = flat.toJSON();
    const approvedMappings = f.flatUsers || [];
    const primaryUser =
      approvedMappings.find((m) => m.role === 'OWNER')?.user ||
      approvedMappings[0]?.user ||
      f.owner ||
      null;

    return {
      flatId: f.id,
      flatNumber: f.flatNumber,
      wing: f.wing || 'Main',
      floor: f.floor,
      type: f.type,
      committeeRole: f.committeeRole || 'SOCIETY_MEMBER',
      isBuildingAdmin: Boolean(f.isBuildingAdmin),
      isKeyOfficeBearer: KEY_OFFICE_BEARERS.includes(f.committeeRole),
      isCoreMember: f.committeeRole && f.committeeRole !== 'SOCIETY_MEMBER',
      residentName: primaryUser?.name || f.ownerName || 'Vacant Flat',
      residentPhone: primaryUser?.phone || f.ownerPhone || '',
      residentEmail: primaryUser?.email || '',
      userId: primaryUser?.id || null,
      isAppRegistered: Boolean(f.isAppRegistered || approvedMappings.length > 0),
      accounts: approvedMappings.map((m) => ({
        userFlatId: m.id,
        userId: m.user?.id || m.userId,
        name: m.user?.name || 'Resident',
        phone: m.user?.phone || '',
        email: m.user?.email || '',
        role: m.user?.role || 'OWNER',
        flatRole: m.role,
      })),
    };
  });

  formatted.sort((a, b) => {
    const rankA = ROLE_SORT_ORDER[a.committeeRole] ?? 99;
    const rankB = ROLE_SORT_ORDER[b.committeeRole] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    if (a.isBuildingAdmin !== b.isBuildingAdmin) return a.isBuildingAdmin ? -1 : 1;
    const wingCmp = String(a.wing).localeCompare(String(b.wing));
    if (wingCmp !== 0) return wingCmp;
    return String(a.flatNumber).localeCompare(String(b.flatNumber), undefined, { numeric: true });
  });

  const coreMembers = formatted.filter((m) => m.isCoreMember);
  const summary = {
    chairman: formatted.find((m) => m.committeeRole === 'CHAIRMAN') || null,
    secretary: formatted.find((m) => m.committeeRole === 'SECRETARY') || null,
    treasurer: formatted.find((m) => m.committeeRole === 'TREASURER') || null,
    coreCommitteeCount: coreMembers.length,
    recommendedMaxCoreMembers: RECOMMENDED_MAX_CORE_MEMBERS,
    adminAccessCount: formatted.filter((m) => m.isBuildingAdmin).length,
  };

  return { members: formatted, summary };
};

module.exports = {
  VALID_COMMITTEE_ROLES,
  KEY_OFFICE_BEARERS,
  RECOMMENDED_MAX_CORE_MEMBERS,
  syncFlatAdminUsers,
  wouldLeaveZeroAdmins,
  getSocietyCommitteeFlats,
};
