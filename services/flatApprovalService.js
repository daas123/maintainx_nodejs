const { Flat, User, UserFlat } = require('../models');

const normalizePhone = (value) => {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  if (trimmed.length === 0) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return trimmed;
};

/**
 * Determine if a user is the Primary Flat Owner of a given flat.
 * Primary Owner is either matched by `flat.ownerPhone === user.phone` or flagged `isPrimaryOwner === true`.
 */
const isUserPrimaryOwner = ({ user, flat, mapping }) => {
  if (!mapping || mapping.status !== 'APPROVED') return false;
  if (mapping.isPrimaryOwner === true) return true;
  const flatPhone = normalizePhone(flat?.ownerPhone);
  const userPhone = normalizePhone(user?.phone);
  return Boolean(flatPhone && userPhone && flatPhone === userPhone);
};

/**
 * Decide initial status, primary owner flag, and approvalTarget for a flat join/register request.
 *
 * Rules:
 * 1. If flat has a prefilled `ownerPhone` and applicant's phone matches it -> Auto-APPROVED as Primary Owner.
 * 2. Else if flat already has a prefilled `ownerPhone` OR already has an approved Primary Owner ->
 *    PENDING with `approvalTarget = 'FLAT_OWNER'` (only the Flat Owner handles additional members).
 * 3. Else (no `ownerPhone` prefilled and no approved Primary Owner yet) ->
 *    PENDING with `approvalTarget = 'BUILDING_ADMIN'` (Building Admin approves the first owner).
 */
const resolveJoinApprovalPolicy = ({
  flat,
  applicantPhone,
  approvedMappings = [],
  preferredApprovalTarget,
}) => {
  const cleanApplicantPhone = normalizePhone(applicantPhone);
  const cleanFlatOwnerPhone = normalizePhone(flat?.ownerPhone);

  const isOwnerPhoneMatch = Boolean(
    cleanApplicantPhone && cleanFlatOwnerPhone && cleanApplicantPhone === cleanFlatOwnerPhone
  );

  if (isOwnerPhoneMatch) {
    return {
      autoApproved: true,
      status: 'APPROVED',
      approvalTarget: 'BUILDING_ADMIN',
      isPrimaryOwner: true,
      isOwnerPhoneMatch: true,
      hasFlatOwner: true,
    };
  }

  const hasApprovedPrimaryOwner = approvedMappings.some(
    (m) => m.isPrimaryOwner === true || m.role === 'OWNER'
  );
  const hasFlatOwner = Boolean(cleanFlatOwnerPhone || hasApprovedPrimaryOwner);

  const normalizedPreferred = preferredApprovalTarget
    ? String(preferredApprovalTarget).trim().toUpperCase()
    : null;

  let approvalTarget = hasFlatOwner ? 'FLAT_OWNER' : 'BUILDING_ADMIN';
  if (hasFlatOwner && normalizedPreferred === 'BUILDING_ADMIN') {
    approvalTarget = 'BUILDING_ADMIN';
  } else if (hasFlatOwner && normalizedPreferred === 'FLAT_OWNER') {
    approvalTarget = 'FLAT_OWNER';
  }

  return {
    autoApproved: false,
    status: 'PENDING',
    approvalTarget,
    isPrimaryOwner: false,
    isOwnerPhoneMatch: false,
    hasFlatOwner,
  };
};

/**
 * Sync UserFlat primary ownership & pending request targets when a flat's `ownerPhone`
 * is created or updated by Building Admin or Super Admin.
 */
const syncFlatOwnerPhoneSideEffects = async ({ flat, ownerName, ownerPhone }) => {
  const cleanPhone = normalizePhone(ownerPhone);
  if (!flat) return;

  if (cleanPhone) {
    // 1. Check if a user with this phone already exists across societies
    const matchedUser = await User.findOne({
      where: { phone: cleanPhone },
    });

    if (matchedUser) {
      // Demote any previous primary owner flags on other accounts of this flat
      if (typeof UserFlat.update === 'function') {
        await UserFlat.update(
          { isPrimaryOwner: false },
          { where: { flatId: flat.id } }
        );
      }

      const [uf, created] = await UserFlat.findOrCreate({
        where: { userId: matchedUser.id, flatId: flat.id },
        defaults: {
          societyId: flat.societyId,
          role: 'OWNER',
          status: 'APPROVED',
          approvalTarget: 'BUILDING_ADMIN',
          isPrimaryOwner: true,
          approvalDate: new Date(),
          notes: 'Auto-approved: Phone matches registered Flat Owner contact.',
        },
      });

      if (!created) {
        uf.role = 'OWNER';
        uf.status = 'APPROVED';
        uf.isPrimaryOwner = true;
        uf.approvalDate = uf.approvalDate || new Date();
        await uf.save();
      }

      if (!matchedUser.flatId) {
        matchedUser.flatId = flat.id;
        matchedUser.societyId = flat.societyId;
        await matchedUser.save();
      }

      if (flat.isBuildingAdmin && matchedUser.role !== 'ADMIN' && matchedUser.role !== 'SUPER_ADMIN') {
        matchedUser.role = 'ADMIN';
        await matchedUser.save();
      }

      if (ownerName && !matchedUser.name) {
        matchedUser.name = ownerName;
        await matchedUser.save();
      }

      await flat.update({ isAppRegistered: true });
    }

    // 2. Route any remaining PENDING requests on this flat to FLAT_OWNER
    if (typeof UserFlat.update === 'function') {
      await UserFlat.update(
        { approvalTarget: 'FLAT_OWNER' },
        { where: { flatId: flat.id, status: 'PENDING' } }
      );
    }
  } else {
    // If ownerPhone was cleared and no approved primary owner remains, route pending requests to BUILDING_ADMIN
    const approvedPrimary = await UserFlat.findOne({
      where: { flatId: flat.id, status: 'APPROVED', isPrimaryOwner: true },
    });
    if (!approvedPrimary && typeof UserFlat.update === 'function') {
      await UserFlat.update(
        { approvalTarget: 'BUILDING_ADMIN' },
        { where: { flatId: flat.id, status: 'PENDING' } }
      );
    }
  }
};

module.exports = {
  normalizePhone,
  isUserPrimaryOwner,
  resolveJoinApprovalPolicy,
  syncFlatOwnerPhoneSideEffects,
};
