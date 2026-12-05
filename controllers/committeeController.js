const { Op } = require('sequelize');
const { Flat, User } = require('../models');
const {
  VALID_COMMITTEE_ROLES,
  KEY_OFFICE_BEARERS,
  syncFlatAdminUsers,
  wouldLeaveZeroAdmins,
  getSocietyCommitteeFlats,
} = require('../services/committeeService');

/**
 * GET /api/committee
 * Public to authenticated society residents & admins.
 * Returns the live society core committee (Chairman, Secretary, Treasurer, Committee Members, Building Admins).
 */
const getSocietyCommittee = async (req, res) => {
  try {
    const { societyId, userId } = req.user;
    if (!societyId) {
      return res.json({
        success: true,
        data: [],
        summary: {
          chairman: null,
          secretary: null,
          treasurer: null,
          coreCommitteeCount: 0,
          recommendedMaxCoreMembers: 13,
          adminAccessCount: 0,
        },
        canManageCommittee: false,
      });
    }

    const dbUser = await User.findByPk(userId, { attributes: ['id', 'role', 'isActive'] });
    const { members, summary } = await getSocietyCommitteeFlats(societyId, { includeAllFlats: false });

    res.json({
      success: true,
      count: members.length,
      data: members,
      summary,
      canManageCommittee: Boolean(dbUser && dbUser.isActive && dbUser.role === 'ADMIN'),
    });
  } catch (err) {
    console.error('getSocietyCommittee error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/admin/committee
 * Admin / Office-bearer endpoint returning ALL active flats in the society
 * so Chairman / Secretary / Treasurer / Building Admin can assign/update roles & access.
 */
const getAdminCommitteeFlats = async (req, res) => {
  try {
    const societyId = req.user.societyId;
    if (!societyId) {
      return res.status(400).json({ success: false, message: 'No active society found for this admin.' });
    }

    const { members, summary } = await getSocietyCommitteeFlats(societyId, { includeAllFlats: true });

    res.json({
      success: true,
      count: members.length,
      data: members,
      summary,
    });
  } catch (err) {
    console.error('getAdminCommitteeFlats error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * PUT /api/admin/committee/:flatId/role
 * Updates committee designation (CHAIRMAN, SECRETARY, TREASURER, COMMITTEE_MEMBER, SOCIETY_MEMBER)
 * and optionally Building Admin access (`isBuildingAdmin`) for a flat in the admin's society.
 */
const updateFlatCommitteeRole = async (req, res) => {
  try {
    const { flatId } = req.params;
    const { committeeRole, isBuildingAdmin, replaceExisting = false } = req.body;
    const societyId = req.user.societyId;

    if (!VALID_COMMITTEE_ROLES.includes(committeeRole)) {
      return res.status(400).json({
        success: false,
        message: `Invalid committee role. Must be one of: ${VALID_COMMITTEE_ROLES.join(', ')}`,
      });
    }

    const flat = await Flat.findByPk(flatId);
    if (!flat || flat.societyId !== societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found in your society.' });
    }

    // Determine target isBuildingAdmin value
    const nextAdminFlag =
      isBuildingAdmin !== undefined ? Boolean(isBuildingAdmin) : flat.isBuildingAdmin;

    // Prevent revoking the very last Building Admin in the society
    if (flat.isBuildingAdmin && !nextAdminFlag && (await wouldLeaveZeroAdmins(flat))) {
      return res.status(400).json({
        success: false,
        message:
          'Cannot remove Building Admin access from the last admin in this society. Grant access to another member first.',
      });
    }

    // If assigning a key single-seat post (Chairman, Secretary, Treasurer) and replaceExisting=true,
    // gracefully move the previous holder to COMMITTEE_MEMBER so leadership transitions cleanly.
    if (replaceExisting && KEY_OFFICE_BEARERS.includes(committeeRole)) {
      await Flat.update(
        { committeeRole: 'COMMITTEE_MEMBER' },
        {
          where: {
            societyId,
            committeeRole,
            id: { [Op.ne]: flat.id },
          },
        }
      );
    }

    flat.committeeRole = committeeRole;
    if (isBuildingAdmin !== undefined) {
      flat.isBuildingAdmin = nextAdminFlag;
    }
    await flat.save();

    if (isBuildingAdmin !== undefined) {
      await syncFlatAdminUsers(flat);
    }

    res.json({
      success: true,
      message: `Updated Flat ${flat.wing}-${flat.flatNumber} to ${committeeRole}${
        isBuildingAdmin !== undefined
          ? flat.isBuildingAdmin
            ? ' with Admin Access'
            : ' (Admin Access Removed)'
          : ''
      }.`,
      data: {
        flatId: flat.id,
        committeeRole: flat.committeeRole,
        isBuildingAdmin: flat.isBuildingAdmin,
      },
    });
  } catch (err) {
    console.error('updateFlatCommitteeRole error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/admin/committee/:flatId/toggle-admin
 * Grants or revokes Building Admin access (`isBuildingAdmin`) for a flat in the admin's society.
 * Also supports passing explicit `{ isBuildingAdmin: true|false }` in body.
 */
const toggleFlatAdminAccess = async (req, res) => {
  try {
    const { flatId } = req.params;
    const societyId = req.user.societyId;

    const flat = await Flat.findByPk(flatId);
    if (!flat || flat.societyId !== societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found in your society.' });
    }

    const nextAdminFlag =
      req.body?.isBuildingAdmin !== undefined
        ? Boolean(req.body.isBuildingAdmin)
        : !flat.isBuildingAdmin;

    if (flat.isBuildingAdmin && !nextAdminFlag && (await wouldLeaveZeroAdmins(flat))) {
      return res.status(400).json({
        success: false,
        message:
          'Cannot remove Building Admin access from the last admin in this society. Grant access to another member first.',
      });
    }

    flat.isBuildingAdmin = nextAdminFlag;
    await flat.save();

    await syncFlatAdminUsers(flat);

    res.json({
      success: true,
      message: `Flat ${flat.wing}-${flat.flatNumber} ${
        flat.isBuildingAdmin ? 'granted' : 'removed from'
      } Building Admin access.`,
      data: {
        flatId: flat.id,
        isBuildingAdmin: flat.isBuildingAdmin,
        committeeRole: flat.committeeRole,
      },
    });
  } catch (err) {
    console.error('toggleFlatAdminAccess error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  getSocietyCommittee,
  getAdminCommitteeFlats,
  updateFlatCommitteeRole,
  toggleFlatAdminAccess,
};
