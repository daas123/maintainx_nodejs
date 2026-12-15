const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const { Flat, User, UserFlat, MaintenanceBill, Payment } = require('../models');
const { normalizePhone, syncFlatOwnerPhoneSideEffects } = require('../services/flatApprovalService');

// ─── POST /api/flats ──────────────────────────────────────────────────────────
const createFlat = async (req, res) => {
  try {
    const { flatNumber, floor, wing, type, maxAccounts } = req.body;
    const societyId = req.user.societyId;
    if (!flatNumber) return res.status(400).json({ success: false, message: 'flatNumber is required.' });

    const cleanFlatNo = String(flatNumber).trim();
    const cleanWing = (wing && String(wing).trim().length > 0) ? String(wing).trim() : 'Main';

    // Strict uniqueness check: No two flats with same flatNumber in the same wing
    const existing = await Flat.findOne({
      where: { societyId, flatNumber: cleanFlatNo, wing: cleanWing },
    });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: `Flat ${cleanFlatNo} already exists in Wing ${cleanWing}. Duplicate flat entry in the same wing is strictly prohibited.`,
      });
    }

    const flat = await Flat.create({
      societyId,
      flatNumber: cleanFlatNo,
      wing: cleanWing,
      floor: floor !== undefined ? parseInt(floor) : null,
      type: type || 'FLAT',
      maxAccounts: maxAccounts ? parseInt(maxAccounts) : 5,
      isActive: true,
    });
    res.status(201).json({ success: true, message: 'Flat created.', data: flat });
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError' || err.message?.includes('already exists in Wing')) {
      return res.status(409).json({ success: false, message: err.message || 'Flat number already exists in this wing.' });
    }
    console.error('CreateFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/flats ───────────────────────────────────────────────────────────
const listFlats = async (req, res) => {
  try {
    const where = { societyId: req.user.societyId };
    if (req.query.isActive !== undefined) where.isActive = req.query.isActive === 'true';
    if (req.query.floor !== undefined) where.floor = parseInt(req.query.floor);
    if (req.query.wing !== undefined) where.wing = String(req.query.wing).trim();

    const flats = await Flat.findAll({
      where,
      include: [
        { model: User, as: 'owner', attributes: ['id', 'name', 'email', 'phone'] },
        {
          model: UserFlat,
          as: 'flatUsers',
          include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email', 'phone', 'role', 'createdAt'] }],
        },
      ],
      order: [['wing', 'ASC'], ['floor', 'ASC'], ['flatNumber', 'ASC']],
    });

    const enrichedFlats = flats.map(f => {
      const flatObj = f.toJSON();
      const allUsers = flatObj.flatUsers || [];
      const approvedUsers = allUsers.filter(u => u.status === 'APPROVED');
      const pendingUsers = allUsers.filter(u => u.status === 'PENDING');

      flatObj.accountsCount = allUsers.length;
      flatObj.activeAccountsCount = approvedUsers.length;
      flatObj.pendingAccountsCount = pendingUsers.length;
      flatObj.maxAccounts = flatObj.maxAccounts || 5;
      flatObj.accounts = allUsers.map(u => ({
        userFlatId: u.id,
        userId: u.user?.id || u.userId,
        name: u.user?.name || 'Resident',
        phone: u.user?.phone || '',
        email: u.user?.email || '',
        role: u.role || 'RESIDENT',
        status: u.status || 'APPROVED',
        approvalTarget: u.approvalTarget || 'BUILDING_ADMIN',
        isPrimaryOwner: Boolean(u.isPrimaryOwner),
        notes: u.notes || null,
        joinedAt: u.createdAt || null,
      }));
      return flatObj;
    });

    res.json({ success: true, count: enrichedFlats.length, data: enrichedFlats });
  } catch (err) {
    console.error('ListFlats error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/flats/:id ───────────────────────────────────────────────────────
const getFlat = async (req, res) => {
  try {
    const flat = await Flat.findByPk(req.params.id, {
      include: [
        { model: User, as: 'owner', attributes: ['id', 'name', 'email', 'phone'] },
        {
          model: UserFlat,
          as: 'flatUsers',
          include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email', 'phone', 'role', 'createdAt'] }],
        },
        {
          model: MaintenanceBill, as: 'bills',
          limit: 12,
          order: [['year', 'DESC'], ['month', 'DESC']],
          include: [{ model: Payment, as: 'payment', attributes: ['paidAt', 'method', 'status'] }],
        },
      ],
    });

    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const dbUser = req.user?.userId ? await User.findByPk(req.user.userId, { attributes: ['id', 'role'] }) : null;
    const callerRole = dbUser?.role || req.user.role;
    const isAdminOrSuper = ['ADMIN', 'SUPER_ADMIN'].includes(callerRole);
    const hasFlatMapping = (flat.flatUsers || []).some(
      (u) => u.userId === req.user.userId && u.status === 'APPROVED'
    );
    if (!isAdminOrSuper && !hasFlatMapping && flat.owner?.id !== req.user.userId) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const flatObj = flat.toJSON();
    const allUsers = flatObj.flatUsers || [];
    flatObj.accountsCount = allUsers.length;
    flatObj.activeAccountsCount = allUsers.filter(u => u.status === 'APPROVED').length;
    flatObj.pendingAccountsCount = allUsers.filter(u => u.status === 'PENDING').length;
    flatObj.maxAccounts = flatObj.maxAccounts || 5;
    flatObj.accounts = allUsers.map(u => ({
      userFlatId: u.id,
      userId: u.user?.id || u.userId,
      name: u.user?.name || 'Resident',
      phone: u.user?.phone || '',
      email: u.user?.email || '',
      role: u.role || 'RESIDENT',
      status: u.status || 'APPROVED',
      approvalTarget: u.approvalTarget || 'BUILDING_ADMIN',
      isPrimaryOwner: Boolean(u.isPrimaryOwner),
      notes: u.notes || null,
      joinedAt: u.createdAt || null,
    }));

    res.json({ success: true, data: flatObj });
  } catch (err) {
    console.error('GetFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PUT /api/flats/:id ───────────────────────────────────────────────────────
const updateFlat = async (req, res) => {
  try {
    const flat = await Flat.findByPk(req.params.id);
    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const { flatNumber, floor, wing, type, isActive, maxAccounts } = req.body;

    if (flatNumber || wing) {
      const cleanFlatNo = flatNumber ? String(flatNumber).trim() : flat.flatNumber;
      const cleanWing = wing !== undefined ? ((wing && String(wing).trim()) || 'Main') : flat.wing;

      const duplicate = await Flat.findOne({
        where: {
          societyId: req.user.societyId,
          flatNumber: cleanFlatNo,
          wing: cleanWing,
          id: { [Op.ne]: flat.id },
        },
      });
      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: `Flat ${cleanFlatNo} already exists in Wing ${cleanWing}. Duplicate flat entry in the same wing is strictly prohibited.`,
        });
      }
    }

    await flat.update({
      ...(flatNumber && { flatNumber: String(flatNumber).trim() }),
      ...(wing !== undefined && { wing: (wing && String(wing).trim()) || 'Main' }),
      ...(floor !== undefined && { floor: parseInt(floor) }),
      ...(type && { type }),
      ...(isActive !== undefined && { isActive: Boolean(isActive) }),
      ...(maxAccounts !== undefined && { maxAccounts: parseInt(maxAccounts) }),
    });
    res.json({ success: true, message: 'Flat updated.', data: flat });
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError' || err.message?.includes('already exists in Wing')) {
      return res.status(409).json({ success: false, message: err.message || 'Flat number already exists in this wing.' });
    }
    console.error('UpdateFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── DELETE /api/flats/:id  (soft delete) ────────────────────────────────────
const deleteFlat = async (req, res) => {
  try {
    const flat = await Flat.findByPk(req.params.id);
    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }
    await flat.update({ isActive: false });
    res.json({ success: true, message: 'Flat deactivated.' });
  } catch (err) {
    console.error('DeleteFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── POST /api/admin/flats/manual-register ────────────────────────────────────
const manualRegisterFlat = async (req, res) => {
  try {
    const { flatNumber, wing = 'Main', residentName, phone, residentType = 'TENANT', registrationNo, preApprove = true } = req.body;
    const societyId = req.user.societyId;

    if (!flatNumber) {
      return res.status(400).json({ success: false, message: 'flatNumber is required.' });
    }

    const cleanFlatNo = String(flatNumber).trim();
    const cleanWing = String(wing).trim().length > 0 ? String(wing).trim() : 'Main';
    const cleanRegNo = registrationNo ? String(registrationNo).trim() : `REG-${cleanFlatNo}-${cleanWing}`;

    // Find or create flat (guarantees strictly one flat entry per wing)
    let [flat, created] = await Flat.findOrCreate({
      where: { societyId, flatNumber: cleanFlatNo, wing: cleanWing },
      defaults: {
        floor: 1,
        type: 'FLAT',
        isActive: true,
        maxAccounts: 5,
      }
    });

    await flat.update({
      ownerName: residentName !== undefined ? (residentName ? String(residentName).trim() : null) : flat.ownerName,
      ownerPhone: phone !== undefined ? normalizePhone(phone) : flat.ownerPhone,
      residentType: residentType.toUpperCase() === 'TENANT' ? 'TENANT' : 'OWNER',
      registrationNo: cleanRegNo,
      registrationSource: 'ADMIN_MANUAL',
    });

    // If a user with this phone already exists, auto-link and approve them!
    const cleanPhone = normalizePhone(phone);
    if (cleanPhone) {
      const isOwnerRole = residentType.toUpperCase() === 'OWNER';
      if (isOwnerRole) {
        await syncFlatOwnerPhoneSideEffects({
          flat,
          ownerName: residentName ? String(residentName).trim() : null,
          ownerPhone: cleanPhone,
        });
      } else {
        const existingUser = await User.findOne({ where: { phone: cleanPhone } });
        if (existingUser) {
          await UserFlat.upsert({
            userId: existingUser.id,
            flatId: flat.id,
            societyId,
            role: 'RESIDENT',
            status: preApprove ? 'APPROVED' : 'PENDING',
            approvalTarget: 'BUILDING_ADMIN',
            isPrimaryOwner: false,
          });
          if (!existingUser.flatId) {
            existingUser.flatId = flat.id;
            existingUser.societyId = societyId;
            await existingUser.save();
          }
          await flat.update({ isAppRegistered: true });
        }
      }
    }

    res.status(200).json({
      success: true,
      message: `Flat ${cleanFlatNo} (Wing ${cleanWing}) successfully pre-registered for ${residentType} ${residentName || ''}. Registration No: ${cleanRegNo}. Direct onboarding enabled.`,
      data: flat,
    });
  } catch (err) {
    console.error('manualRegisterFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/admin/flats/:id/accounts ───────────────────────────────────────
const getFlatAccounts = async (req, res) => {
  try {
    const { id } = req.params;
    const flat = await Flat.findByPk(id, {
      include: [
        {
          model: UserFlat,
          as: 'flatUsers',
          include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email', 'phone', 'role', 'createdAt'] }],
        },
      ],
    });

    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const flatObj = flat.toJSON();
    const accounts = (flatObj.flatUsers || []).map(u => ({
      userFlatId: u.id,
      userId: u.user?.id || u.userId,
      name: u.user?.name || 'Resident',
      phone: u.user?.phone || '',
      email: u.user?.email || '',
      role: u.role || 'RESIDENT',
      status: u.status || 'APPROVED',
      approvalTarget: u.approvalTarget || 'BUILDING_ADMIN',
      isPrimaryOwner: Boolean(u.isPrimaryOwner),
      notes: u.notes || null,
      joinedAt: u.createdAt || null,
    }));

    res.json({
      success: true,
      data: {
        flatId: flat.id,
        flatNumber: flat.flatNumber,
        wing: flat.wing,
        floor: flat.floor,
        ownerName: flat.ownerName || null,
        ownerPhone: flat.ownerPhone || null,
        residentType: flat.residentType || 'OWNER',
        maxAccounts: flat.maxAccounts || 5,
        accountsCount: accounts.length,
        activeAccountsCount: accounts.filter(a => a.status === 'APPROVED').length,
        pendingAccountsCount: accounts.filter(a => a.status === 'PENDING').length,
        accounts,
      },
    });
  } catch (err) {
    console.error('getFlatAccounts error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── DELETE /api/admin/flats/:id/accounts/:userFlatId ─────────────────────────
const unlinkFlatAccount = async (req, res) => {
  try {
    const { id: flatId, userFlatId } = req.params;
    const mapping = await UserFlat.findOne({
      where: { id: userFlatId, flatId, societyId: req.user.societyId },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'flatId'] }],
    });

    if (!mapping) {
      return res.status(404).json({ success: false, message: 'Account mapping not found on this flat.' });
    }

    const userName = mapping.user?.name || 'Resident';
    const userId = mapping.userId;

    // Remove user flat mapping
    await mapping.destroy();

    // If user's active flatId points to this flat, clear it
    if (mapping.user && mapping.user.flatId === flatId) {
      const remainingMapping = await UserFlat.findOne({ where: { userId, status: 'APPROVED' } });
      await User.update(
        { flatId: remainingMapping ? remainingMapping.flatId : null },
        { where: { id: userId } }
      );
    }

    res.json({
      success: true,
      message: `Account for ${userName} unlinked from this flat successfully.`,
    });
  } catch (err) {
    console.error('unlinkFlatAccount error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PATCH /api/admin/flats/:id/max-accounts ─────────────────────────────────
const updateFlatAccountsLimit = async (req, res) => {
  try {
    const { id } = req.params;
    const { maxAccounts } = req.body;
    if (!maxAccounts || parseInt(maxAccounts) < 1) {
      return res.status(400).json({ success: false, message: 'maxAccounts must be at least 1.' });
    }

    const flat = await Flat.findByPk(id);
    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const activeCount = await UserFlat.count({
      where: { flatId: id, status: 'APPROVED' },
    });
    const parsedMax = parseInt(maxAccounts, 10);
    if (parsedMax < activeCount) {
      return res.status(400).json({
        success: false,
        message: `Cannot set maxAccounts (${parsedMax}) below active approved accounts (${activeCount}).`,
      });
    }

    await flat.update({ maxAccounts: parsedMax });
    res.json({
      success: true,
      message: `Flat ${flat.flatNumber} (${flat.wing}) max accounts limit set to ${parsedMax}.`,
      data: flat,
    });
  } catch (err) {
    console.error('updateFlatAccountsLimit error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── POST /api/admin/flats/:id/accounts (Add secondary resident/co-owner) ────
const addFlatAccount = async (req, res) => {
  try {
    const { id: flatId } = req.params;
    const { name, phone, role = 'RESIDENT' } = req.body;
    const societyId = req.user.societyId;

    const cleanName = name ? String(name).trim() : '';
    const cleanPhone = normalizePhone(phone);
    if (!cleanName || !cleanPhone) {
      return res.status(400).json({
        success: false,
        message: 'Resident name and mobile number are required.',
      });
    }

    const flat = await Flat.findByPk(flatId);
    if (!flat || flat.societyId !== societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const approvedCount = await UserFlat.count({
      where: { flatId: flat.id, status: 'APPROVED' },
    });
    const maxAccounts = flat.maxAccounts || 5;
    if (approvedCount >= maxAccounts) {
      return res.status(400).json({
        success: false,
        message: `Flat ${flat.flatNumber} (Wing ${flat.wing}) has reached its maximum accounts limit (${maxAccounts}).`,
      });
    }

    let user = await User.findOne({ where: { phone: cleanPhone } });
    if (!user) {
      const hashedPassword = await bcrypt.hash('password123', 10);
      user = await User.create({
        societyId,
        flatId: flat.id,
        name: cleanName,
        email: `user.${cleanPhone}@maintainx.com`,
        password: hashedPassword,
        phone: cleanPhone,
        role: 'OWNER',
        isActive: true,
      });
    } else if (!user.flatId) {
      user.flatId = flat.id;
      user.societyId = user.societyId || societyId;
      await user.save();
    }

    const allowedRoles = ['RESIDENT', 'TENANT', 'OWNER'];
    const normalizedRole = allowedRoles.includes(String(role).toUpperCase())
      ? String(role).toUpperCase()
      : 'RESIDENT';

    const existing = await UserFlat.findOne({
      where: { userId: user.id, flatId: flat.id },
    });

    let mapping;
    if (existing) {
      existing.role = normalizedRole;
      existing.status = 'APPROVED';
      existing.approvalDate = existing.approvalDate || new Date();
      existing.approvedById = req.user.userId;
      await existing.save();
      mapping = existing;
    } else {
      mapping = await UserFlat.create({
        userId: user.id,
        flatId: flat.id,
        societyId,
        role: normalizedRole,
        status: 'APPROVED',
        approvalTarget: 'BUILDING_ADMIN',
        isPrimaryOwner: false,
        approvalDate: new Date(),
        approvedById: req.user.userId,
        notes: 'Linked by Building Admin via Flat Accounts Manager.',
      });
    }

    await flat.update({ isAppRegistered: true });

    res.status(201).json({
      success: true,
      message: `Account for ${cleanName} (${cleanPhone}) added to Flat ${flat.flatNumber} (${flat.wing}).`,
      data: {
        userFlatId: mapping.id,
        userId: user.id,
        name: user.name,
        phone: user.phone,
        role: mapping.role,
        status: mapping.status,
        isPrimaryOwner: Boolean(mapping.isPrimaryOwner),
      },
    });
  } catch (err) {
    console.error('addFlatAccount error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PATCH /api/admin/flats/:id/owner (Building Admin updates owner name/phone) ─
const updateFlatOwnerDetails = async (req, res) => {
  try {
    const { id } = req.params;
    const { ownerName, ownerPhone, residentType } = req.body;

    const flat = await Flat.findByPk(id);
    if (!flat || flat.societyId !== req.user.societyId) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const nextOwnerName = ownerName !== undefined
      ? (ownerName && String(ownerName).trim() ? String(ownerName).trim() : null)
      : flat.ownerName;
    const nextOwnerPhone = ownerPhone !== undefined
      ? normalizePhone(ownerPhone)
      : flat.ownerPhone;
    const nextResidentType = residentType !== undefined
      ? (String(residentType).toUpperCase() === 'TENANT' ? 'TENANT' : 'OWNER')
      : flat.residentType;

    await flat.update({
      ownerName: nextOwnerName,
      ownerPhone: nextOwnerPhone,
      residentType: nextResidentType,
      ...(nextOwnerPhone && { registrationSource: 'ADMIN_MANUAL' }),
    });

    await syncFlatOwnerPhoneSideEffects({
      flat,
      ownerName: nextOwnerName,
      ownerPhone: nextOwnerPhone,
    });

    res.json({
      success: true,
      message: `Owner details updated for Flat ${flat.flatNumber} (Wing ${flat.wing}).`,
      data: flat,
    });
  } catch (err) {
    console.error('updateFlatOwnerDetails error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  createFlat,
  listFlats,
  getFlat,
  updateFlat,
  deleteFlat,
  manualRegisterFlat,
  getFlatAccounts,
  addFlatAccount,
  unlinkFlatAccount,
  updateFlatAccountsLimit,
  updateFlatOwnerDetails,
};
