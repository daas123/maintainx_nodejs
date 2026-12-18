const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { User, Society, Flat, UserFlat, MaintenanceBill } = require('../models');
const {
  normalizePhone,
  isUserPrimaryOwner,
  resolveJoinApprovalPolicy,
} = require('../services/flatApprovalService');

const _findPhoneMatchedFlats = async (rawPhone) => {
  const cleanPhone = normalizePhone(rawPhone);
  if (!cleanPhone) return [];
  const candidateFlats = await Flat.findAll({
    where: { ownerPhone: { [Op.ne]: null }, isActive: true },
    include: [{ model: Society, as: 'society', attributes: ['id', 'name', 'city', 'buildingCode'] }],
  });
  return candidateFlats.filter((f) => normalizePhone(f.ownerPhone) === cleanPhone);
};

const _syncUserPhoneOwnedFlats = async (user) => {
  if (!user || !user.phone || user.role === 'SUPER_ADMIN') {
    return { matchedFlats: [], hasNewAdminFlat: false, preferredAdminFlat: null };
  }

  const matchedFlats = await _findPhoneMatchedFlats(user.phone);
  let hasNewAdminFlat = false;
  let preferredAdminFlat = null;

  for (const mf of matchedFlats) {
    if (mf.isBuildingAdmin && !preferredAdminFlat) {
      preferredAdminFlat = mf;
    }

    const [mapping, created] = await UserFlat.findOrCreate({
      where: { userId: user.id, flatId: mf.id },
      defaults: {
        societyId: mf.societyId,
        role: 'OWNER',
        status: 'APPROVED',
        approvalTarget: 'BUILDING_ADMIN',
        isPrimaryOwner: true,
        approvalDate: new Date(),
        notes: 'Auto-approved: Phone matches pre-registered flat owner mobile number.',
      },
    });
    if (created && mf.isBuildingAdmin) {
      hasNewAdminFlat = true;
    }
    if (!created && (mapping.status === 'PENDING' || !mapping.isPrimaryOwner)) {
      mapping.status = 'APPROVED';
      mapping.role = 'OWNER';
      mapping.isPrimaryOwner = true;
      mapping.approvalDate = mapping.approvalDate || new Date();
      await mapping.save();
    }
    if (!mf.isAppRegistered) {
      await mf.update({ isAppRegistered: true });
    }
  }

  let dirtyUser = false;
  if ((!user.societyId || !user.flatId) && matchedFlats.length > 0) {
    const focusFlat = preferredAdminFlat || matchedFlats[0];
    user.societyId = focusFlat.societyId;
    user.flatId = focusFlat.id;
    if (focusFlat.isBuildingAdmin && user.role !== 'SUPER_ADMIN') {
      user.role = 'ADMIN';
    }
    dirtyUser = true;
  } else if (hasNewAdminFlat && preferredAdminFlat && user.role !== 'ADMIN') {
    user.societyId = preferredAdminFlat.societyId;
    user.flatId = preferredAdminFlat.id;
    user.role = 'ADMIN';
    dirtyUser = true;
  } else if (user.flatId) {
    const activeMatched = matchedFlats.find((f) => f.id === user.flatId);
    if (activeMatched?.isBuildingAdmin && user.role !== 'ADMIN') {
      user.role = 'ADMIN';
      dirtyUser = true;
    }
  }

  if (dirtyUser && typeof user.save === 'function') {
    await user.save();
  }

  return { matchedFlats, hasNewAdminFlat, preferredAdminFlat };
};

const _extractAdminBuildingsFromMappings = ({ mappings, currentUser }) => {
  const seenSocieties = new Set();
  const adminBuildings = [];

  for (const m of mappings) {
    if (m.status !== 'APPROVED') continue;
    const isOwnerOnFlat =
      isUserPrimaryOwner({ user: currentUser, flat: m.flat, mapping: m }) ||
      m.role === 'OWNER';
    const canAdmin = Boolean(m.flat?.isBuildingAdmin && isOwnerOnFlat);
    if (!canAdmin || !m.societyId || seenSocieties.has(m.societyId)) continue;
    seenSocieties.add(m.societyId);
    adminBuildings.push({
      societyId: m.societyId,
      buildingName: m.society?.name || 'Building',
      buildingCode: m.society?.buildingCode || '',
      city: m.society?.city || '',
      flatId: m.flatId,
      flatNo: m.flat?.flatNumber || 'N/A',
      wing: m.flat?.wing || 'Main',
      committeeRole: m.flat?.committeeRole || 'SOCIETY_MEMBER',
      isActive: currentUser.societyId === m.societyId && currentUser.flatId === m.flatId,
    });
  }

  if (currentUser.role === 'ADMIN' && currentUser.societyId && !seenSocieties.has(currentUser.societyId)) {
    adminBuildings.push({
      societyId: currentUser.societyId,
      buildingName: currentUser.society?.name || 'Building',
      buildingCode: currentUser.society?.buildingCode || '',
      city: currentUser.society?.city || '',
      flatId: currentUser.flatId || `society-${currentUser.societyId}`,
      flatNo: currentUser.flat?.flatNumber || 'Admin',
      wing: currentUser.flat?.wing || 'Main',
      committeeRole: currentUser.flat?.committeeRole || 'COMMITTEE_MEMBER',
      isActive: true,
    });
  }

  return adminBuildings;
};

// ─── Helper ───────────────────────────────────────────────────────────────────
const generateToken = (user) =>
  jwt.sign(
    { userId: user.id, societyId: user.societyId, role: user.role, flatId: user.flatId || null },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );

// ─── POST /api/auth/register ──────────────────────────────────────────────────
const register = async (req, res) => {
  try {
    const { 
      name, 
      email, 
      password, 
      phone, 
      societyId, 
      buildingCode, 
      role = 'OWNER', 
      flatNumber, 
      wing, 
      adminCode 
    } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'name, email, and password are required.' });
    }

    const normalizedRole = role.toUpperCase();

    // ── STRICT RESIDENT REQUIREMENT: Building and Flat Number are mandatory upfront!
    if (normalizedRole !== 'ADMIN') {
      if (!societyId && !buildingCode) {
        return res.status(400).json({
          success: false,
          message: 'Valid building (societyId or buildingCode) is mandatory for resident accounts. No resident account can be created without a building.',
        });
      }

      if (!flatNumber || String(flatNumber).trim() === '') {
        return res.status(400).json({
          success: false,
          message: 'flatNumber is mandatory for resident accounts. No resident account can be created without a flat number.',
        });
      }
    }

    const existing = await User.findOne({ where: { email } });
    if (existing) return res.status(409).json({ success: false, message: 'Email is already registered.' });

    let flatId = null;
    let resolvedSocietyId = null;

    // Resolve society by societyId or buildingCode
    let society = null;
    if (societyId) {
      society = await Society.findByPk(societyId);
    } else if (buildingCode) {
      society = await Society.findOne({ where: { buildingCode: String(buildingCode).trim() } });
    }

    if (normalizedRole === 'ADMIN') {
      if (!society) {
        return res.status(400).json({ success: false, message: 'Valid building (societyId or buildingCode) is required for Admin registration.' });
      }
      if (!adminCode || adminCode !== society.adminCode) {
        return res.status(403).json({ success: false, message: 'Invalid admin code.' });
      }
      resolvedSocietyId = society.id;
    } else {
      if (!society) {
        return res.status(404).json({
          success: false,
          message: 'Building not found for the provided societyId or buildingCode.',
        });
      }

      resolvedSocietyId = society.id;
      const cleanFlatNo = String(flatNumber).trim();
      const cleanWing = (wing && String(wing).trim().length > 0) ? String(wing).trim() : 'Main';

      // Find or create flat in this society
      let flat = await Flat.findOne({
        where: {
          societyId: resolvedSocietyId,
          flatNumber: cleanFlatNo,
          wing: cleanWing,
        },
      });

      if (!flat) {
        flat = await Flat.create({
          societyId: resolvedSocietyId,
          flatNumber: cleanFlatNo,
          wing: cleanWing,
          floor: 1,
          type: 'FLAT',
          isActive: true,
          maxAccounts: 5,
        });
      }

      if (!flat.isActive) {
        return res.status(400).json({ success: false, message: 'This flat is not active.' });
      }

      // Check existing approved users for this flat
      const existingApprovedUsers = await UserFlat.findAll({
        where: {
          flatId: flat.id,
          status: 'APPROVED',
        },
        include: [{ model: User, as: 'user', attributes: ['id', 'name', 'phone', 'email'] }],
      });

      // Check max accounts limit
      const maxAccounts = flat.maxAccounts || 5;
      if (existingApprovedUsers.length >= maxAccounts) {
        return res.status(400).json({
          success: false,
          message: `Flat ${cleanFlatNo} (Wing ${cleanWing}) has reached its maximum accounts limit (${maxAccounts}). Please contact building admin.`,
        });
      }

      // Determine approval requirement via flat ownership policy:
      // - Prefilled ownerPhone match -> Auto-approved as Primary Owner
      // - Flat already has ownerPhone or approved Primary Owner -> Pending for FLAT_OWNER
      // - Flat has no ownerPhone & no approved Primary Owner -> Pending for BUILDING_ADMIN
      const cleanPhone = normalizePhone(phone);
      const policy = resolveJoinApprovalPolicy({
        flat,
        applicantPhone: cleanPhone,
        approvedMappings: existingApprovedUsers,
      });

      const requiresApproval = !policy.autoApproved;

      // Auto-elevate to ADMIN if flat has building admin clearance and phone matches ownerPhone
      const finalRole = (flat.isBuildingAdmin && policy.isOwnerPhoneMatch) ? 'ADMIN' : normalizedRole;

      flatId = flat.id;

      const hashedPassword = await bcrypt.hash(password, 12);
      const user = await User.create({
        name,
        email,
        password: hashedPassword,
        phone: phone || null,
        role: finalRole,
        societyId: resolvedSocietyId,
        // If requires approval, flatId is null until approved
        flatId: requiresApproval ? null : flatId,
      });

      const existingResidentName = existingApprovedUsers[0]?.user?.name || flat.ownerName || 'Existing Resident';
      const requestNotes = policy.isOwnerPhoneMatch
        ? 'Pre-approved without admin intervention (Mobile matched registered flat owner).'
        : policy.approvalTarget === 'FLAT_OWNER'
          ? `Additional resident account request on Flat ${cleanFlatNo} (${cleanWing}). Pending Flat Owner approval (${existingResidentName}).`
          : `Primary resident request for Flat ${cleanFlatNo} (${cleanWing}). No owner mobile prefilled — pending Building Admin approval.`;

      await UserFlat.create({
        userId: user.id,
        flatId: flatId,
        societyId: resolvedSocietyId,
        role: finalRole === 'ADMIN' ? 'OWNER' : finalRole,
        status: policy.status,
        approvalTarget: policy.approvalTarget,
        isPrimaryOwner: policy.isPrimaryOwner,
        notes: requestNotes,
        approvalDate: policy.autoApproved ? new Date() : null,
      });

      // If auto-approved owner, mark flat as app registered
      if (policy.autoApproved) {
        await flat.update({
          ownerName: flat.ownerName || name,
          ownerPhone: flat.ownerPhone || cleanPhone,
          isAppRegistered: true,
          residentType: finalRole === 'TENANT' ? 'TENANT' : 'OWNER',
          registrationSource: 'APP_SELF',
        });
      }

      const safeUser = user.toJSON();
      delete safeUser.password;
      const token = generateToken(safeUser);

      if (requiresApproval) {
        const approverLabel = policy.approvalTarget === 'FLAT_OWNER'
          ? 'Flat Owner'
          : 'Building Admin';
        const detailMsg = policy.approvalTarget === 'FLAT_OWNER'
          ? `Flat ${cleanFlatNo} (${cleanWing}) already has a registered owner (${existingResidentName}). Your join request has been sent to the Flat Owner for approval.`
          : `No flat owner mobile is pre-registered for Flat ${cleanFlatNo} (${cleanWing}). Your request has been sent to the Building Admin for approval.`;
        return res.status(201).json({
          success: true,
          requiresApproval: true,
          approvalStatus: 'PENDING',
          approvalTarget: policy.approvalTarget,
          approverLabel,
          message: detailMsg,
          data: {
            user: safeUser,
            token,
            approvalStatus: 'PENDING',
            approvalTarget: policy.approvalTarget,
            flatNumber: cleanFlatNo,
            wing: cleanWing,
            existingResidentName,
          },
        });
      }

      return res.status(201).json({ success: true, message: 'Registration successful.', data: { user: safeUser, token } });
    }

    // Fallback for ADMIN role
    const hashedPassword = await bcrypt.hash(password, 12);
    const user = await User.create({
      name,
      email,
      password: hashedPassword,
      phone: phone || null,
      role: normalizedRole,
      societyId: resolvedSocietyId,
      flatId: null,
    });

    const safeUser = user.toJSON();
    delete safeUser.password;
    const token = generateToken(safeUser);

    res.status(201).json({ success: true, message: 'Registration successful.', data: { user: safeUser, token } });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ success: false, message: err.message || 'Internal server error.' });
  }
};

// ─── POST /api/auth/login ─────────────────────────────────────────────────────
const login = async (req, res) => {
  try {
    const { email, phone, identifier, password } = req.body;
    const loginValue = email || phone || identifier;

    if (!loginValue || !password) {
      return res.status(400).json({ success: false, message: 'Email/phone and password are required.' });
    }

    const user = await User.findOne({
      where: {
        [Op.or]: [
          { email: loginValue },
          { phone: loginValue }
        ]
      },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'committeeRole', 'isBuildingAdmin'] },
      ],
    });

    if (!user || !user.isActive) {
      return res.status(401).json({ success: false, message: 'Invalid email/phone or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(401).json({ success: false, message: 'Invalid email/phone or password.' });

    const safeUser = user.toJSON();
    delete safeUser.password;

    // Check if user's phone matches any pre-registered flat ownerPhone across all buildings
    if (user.phone && user.role !== 'SUPER_ADMIN') {
      await _syncUserPhoneOwnedFlats(user);
      if (typeof user.reload === 'function') {
        await user.reload({
          include: [
            { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
            { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'committeeRole', 'isBuildingAdmin'] },
          ],
        });
      }
      safeUser.role = user.role;
      safeUser.societyId = user.societyId;
      safeUser.flatId = user.flatId;
      safeUser.society = user.society;
      safeUser.flat = user.flat;
    }

    // Check if resident has approved or pending flat attachment
    if (user.role !== 'ADMIN') {
      const activeMapping = await UserFlat.findOne({
        where: { userId: user.id, status: 'APPROVED' },
        include: [{ model: Flat, as: 'flat' }],
      });
      if (activeMapping) {
        safeUser.approvalStatus = 'APPROVED';
        safeUser.flat = activeMapping.flat;
      } else {
        const pendingMapping = await UserFlat.findOne({
          where: { userId: user.id, status: 'PENDING' },
          include: [{ model: Flat, as: 'flat' }],
        });
        if (pendingMapping) {
          safeUser.approvalStatus = 'PENDING';
          safeUser.pendingFlat = pendingMapping.flat;
        } else {
          safeUser.approvalStatus = 'NO_FLAT';
        }
      }
    } else {
      safeUser.approvalStatus = 'APPROVED';
    }

    const token = generateToken(safeUser);

    res.json({ success: true, message: 'Login successful.', data: { user: safeUser, token } });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/auth/me ─────────────────────────────────────────────────────────
const getMe = async (req, res) => {
  try {
    const user = await User.findByPk(req.user.userId, {
      attributes: { exclude: ['password'] },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city', 'address', 'buildingCode'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'committeeRole', 'isBuildingAdmin'] },
      ],
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

    const mappings = await UserFlat.findAll({
      where: { userId: user.id, status: 'APPROVED' },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city', 'buildingCode'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing', 'ownerPhone', 'committeeRole', 'isBuildingAdmin'] },
      ],
    });
    const adminBuildings = _extractAdminBuildingsFromMappings({ mappings, currentUser: user });
    const freshToken = generateToken(user.toJSON());

    res.json({
      success: true,
      data: user,
      token: freshToken,
      hasAnyAdminAccess: user.role === 'ADMIN' || adminBuildings.length > 0,
      adminBuildings,
    });
  } catch (err) {
    console.error('GetMe error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── PUT /api/auth/me ─────────────────────────────────────────────────────────
const updateMe = async (req, res) => {
  try {
    const { name, phone, currentPassword, newPassword } = req.body;
    const updateData = {};

    if (name) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone;

    if (newPassword) {
      if (!currentPassword) {
        return res.status(400).json({ success: false, message: 'currentPassword is required to change password.' });
      }
      const user = await User.findByPk(req.user.userId);
      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
      updateData.password = await bcrypt.hash(newPassword, 12);
    }

    await User.update(updateData, { where: { id: req.user.userId } });
    const updated = await User.findByPk(req.user.userId, { attributes: { exclude: ['password'] } });
    res.json({ success: true, message: 'Profile updated.', data: updated });
  } catch (err) {
    console.error('UpdateMe error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── GET /api/auth/my-flats ───────────────────────────────────────────────────
const getMyFlats = async (req, res) => {
  try {
    const { userId } = req.user;
    const currentUser = await User.findByPk(userId, {
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'address', 'city', 'pincode', 'buildingCode'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing', 'floor', 'floorName', 'type', 'committeeRole', 'isBuildingAdmin', 'ownerPhone', 'ownerName'] },
      ],
    });
    if (!currentUser) return res.status(404).json({ success: false, message: 'User not found.' });

    // Discover & auto-link any flats across ALL societies matching normalized ownerPhone
    if (currentUser.phone && currentUser.role !== 'SUPER_ADMIN') {
      await _syncUserPhoneOwnedFlats(currentUser);
    }

    const mappings = await UserFlat.findAll({
      where: { userId },
      include: [
        {
          model: Flat,
          as: 'flat',
          attributes: ['id', 'flatNumber', 'wing', 'floor', 'floorName', 'type', 'isActive', 'committeeRole', 'isBuildingAdmin', 'ownerPhone', 'ownerName'],
        },
        {
          model: Society,
          as: 'society',
          attributes: ['id', 'name', 'address', 'city', 'pincode', 'buildingCode'],
        },
      ],
    });

    const formattedFlats = [];
    for (const m of mappings) {
      const isCurrentlyActive = currentUser.flatId === m.flatId;
      
      let duesAmount = '₹0';
      let dueDateText = 'No Outstanding Dues';
      let status = 'Paid';
      let currentDues = '₹0';
      let arrears = '₹0';
      let arrearsMonth = '';
      let outstandingDetails = [];

      if (m.flatId) {
        const pendingBills = await MaintenanceBill.findAll({
          where: { flatId: m.flatId, status: { [Op.in]: ['PENDING', 'OVERDUE'] } },
          order: [['dueDate', 'ASC']],
        });

        if (pendingBills.length > 0) {
          const totalSum = pendingBills.reduce((sum, b) => sum + parseFloat(b.totalAmount), 0);
          duesAmount = `₹${totalSum.toLocaleString('en-IN')}`;
          status = 'Unpaid';

          // Calculate remaining days
          const today = new Date();
          today.setHours(0,0,0,0);
          const firstDue = new Date(pendingBills[0].dueDate);
          firstDue.setHours(0,0,0,0);
          const diffTime = firstDue - today;
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

          if (diffDays < 0) {
            dueDateText = `Overdue by ${Math.abs(diffDays)} days`;
          } else if (diffDays === 0) {
            dueDateText = 'Due Today';
          } else {
            dueDateText = `Due in ${diffDays} days`;
          }

          // Arrears calculations
          const overdueBills = pendingBills.filter(b => b.status === 'OVERDUE' || new Date(b.dueDate) < today);
          const currentBillList = pendingBills.filter(b => b.status !== 'OVERDUE' && new Date(b.dueDate) >= today);
          
          if (overdueBills.length > 0) {
            const arrearsSum = overdueBills.reduce((sum, b) => sum + parseFloat(b.totalAmount), 0);
            arrears = `₹${arrearsSum.toLocaleString('en-IN')}`;
            
            // Format arrears months
            const months = overdueBills.map(b => {
              const d = new Date(b.dueDate);
              return d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
            });
            arrearsMonth = months.length > 1 ? `${months[0]} - ${months[months.length - 1]}` : months[0];
          }

          if (currentBillList.length > 0) {
            const currentSum = currentBillList.reduce((sum, b) => sum + parseFloat(b.totalAmount), 0);
            currentDues = `₹${currentSum.toLocaleString('en-IN')}`;
          }

          const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
          outstandingDetails = pendingBills.map(b => {
            const monthName = monthNames[b.month - 1] + " " + b.year;
            const isOverdue = b.status === 'OVERDUE' || new Date(b.dueDate) < today;
            return {
              id: b.id,
              month: isOverdue ? monthName : `${monthName} Bill`,
              amount: `₹${parseFloat(b.totalAmount).toLocaleString('en-IN')}`,
              dueDate: b.dueDate ? b.dueDate.toISOString().split('T')[0] : '',
              status: isOverdue ? 'Overdue' : 'Current'
            };
          });
        }
      }

      const isPrimaryOwner = isUserPrimaryOwner({
        user: currentUser,
        flat: m.flat,
        mapping: m,
      });

      let pendingMemberRequestsCount = 0;
      if (isPrimaryOwner && m.flatId) {
        pendingMemberRequestsCount = await UserFlat.count({
          where: {
            flatId: m.flatId,
            status: 'PENDING',
            approvalTarget: 'FLAT_OWNER',
          },
        });
      }

      const isOwnerOnFlat =
        isPrimaryOwner ||
        m.role === 'OWNER';
      const canActAsAdmin = Boolean(m.status === 'APPROVED' && m.flat?.isBuildingAdmin && isOwnerOnFlat);

      formattedFlats.push({
        societyId: m.societyId,
        flatId: m.flatId,
        flatNo: m.flat ? m.flat.flatNumber : 'N/A',
        wing: m.flat ? m.flat.wing : 'Main',
        floor: m.flat ? m.flat.floor : null,
        floorName: m.flat ? m.flat.floorName : null,
        unitType: m.flat ? (m.flat.type || 'FLAT') : 'FLAT',
        buildingName: m.society ? m.society.name : 'Unknown Building',
        buildingCode: m.society ? m.society.buildingCode : '',
        city: m.society ? m.society.city : '',
        address: m.society ? m.society.address : '',
        dues: duesAmount,
        dueDateText,
        status,
        approvalStatus: m.status,
        approvalTarget: m.approvalTarget || 'BUILDING_ADMIN',
        isPrimaryOwner,
        pendingMemberRequestsCount,
        ownerPhone: m.flat?.ownerPhone || null,
        ownerName: m.flat?.ownerName || null,
        currentDues,
        arrears,
        arrearsMonth,
        outstandingDetails,
        role: m.role,
        committeeRole: m.flat?.committeeRole || 'SOCIETY_MEMBER',
        isBuildingAdmin: canActAsAdmin,
        isActive: isCurrentlyActive,
      });
    }

    // If user is a standalone Building Admin (role === 'ADMIN' with a societyId but no flat mapping in that society),
    // surface that building so they can view/manage it in Profile and Building Switcher.
    if (
      currentUser.role === 'ADMIN' &&
      currentUser.societyId &&
      !formattedFlats.some((f) => f.societyId === currentUser.societyId && f.isBuildingAdmin)
    ) {
      formattedFlats.push({
        societyId: currentUser.societyId,
        flatId: currentUser.flatId || `society-${currentUser.societyId}`,
        flatNo: currentUser.flat?.flatNumber || 'Admin',
        wing: currentUser.flat?.wing || 'Main',
        floor: currentUser.flat?.floor ?? null,
        floorName: currentUser.flat?.floorName || null,
        unitType: currentUser.flat?.type || 'ADMIN',
        buildingName: currentUser.society?.name || 'Admin Building',
        buildingCode: currentUser.society?.buildingCode || '',
        city: currentUser.society?.city || '',
        address: currentUser.society?.address || '',
        dues: '₹0',
        dueDateText: 'No Outstanding Dues',
        status: 'Paid',
        approvalStatus: 'APPROVED',
        approvalTarget: 'BUILDING_ADMIN',
        isPrimaryOwner: false,
        pendingMemberRequestsCount: 0,
        ownerPhone: currentUser.phone || null,
        ownerName: currentUser.name || null,
        currentDues: '₹0',
        arrears: '₹0',
        arrearsMonth: '',
        outstandingDetails: [],
        role: 'ADMIN',
        committeeRole: currentUser.flat?.committeeRole || 'COMMITTEE_MEMBER',
        isBuildingAdmin: true,
        isActive: !currentUser.flatId || currentUser.societyId === formattedFlats.find((f) => f.isActive)?.societyId,
      });
    }

    // Prioritize currently active flat, then Admin buildings, then other approved flats
    formattedFlats.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      if (a.isBuildingAdmin !== b.isBuildingAdmin) return a.isBuildingAdmin ? -1 : 1;
      if (a.approvalStatus !== b.approvalStatus) {
        return a.approvalStatus === 'APPROVED' ? -1 : 1;
      }
      return 0;
    });

    const adminBuildings = _extractAdminBuildingsFromMappings({ mappings, currentUser });

    res.json({ success: true, count: formattedFlats.length, adminBuildings, data: formattedFlats });
  } catch (err) {
    console.error('GetMyFlats error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── POST /api/auth/switch-flat/:flatId ───────────────────────────────────────
const switchFlat = async (req, res) => {
  try {
    const { userId } = req.user;
    const { flatId } = req.params;

    if (!flatId) {
      return res.status(400).json({ success: false, message: 'flatId is required.' });
    }

    const currentUser = await User.findByPk(userId, { attributes: ['id', 'role', 'flatId', 'societyId', 'phone'] });
    if (!currentUser) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    // Handle synthetic standalone Admin building ID ('society-<id>')
    if (String(flatId).startsWith('society-')) {
      const targetSocId = parseInt(String(flatId).replace('society-', ''), 10);
      if (!targetSocId || (currentUser.role !== 'ADMIN' && currentUser.societyId !== targetSocId)) {
        return res.status(403).json({ success: false, message: 'You do not have admin access to this building.' });
      }
      await User.update(
        { societyId: targetSocId, flatId: null, role: 'ADMIN' },
        { where: { id: userId } }
      );
      const updatedUser = await User.findByPk(userId, {
        attributes: { exclude: ['password'] },
        include: [
          { model: Society, as: 'society', attributes: ['id', 'name', 'city', 'address'] },
          { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'committeeRole', 'isBuildingAdmin'] },
        ],
      });
      const token = generateToken(updatedUser.toJSON());
      return res.json({
        success: true,
        message: `Switched active admin building to ${updatedUser.society?.name || 'Building'}.`,
        data: { user: updatedUser, token },
      });
    }

    // Verify user has APPROVED access to this flat
    const mapping = await UserFlat.findOne({
      where: { userId, flatId, status: 'APPROVED' },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'ownerPhone', 'committeeRole', 'isBuildingAdmin'] },
      ]
    });

    if (!mapping) {
      return res.status(403).json({ success: false, message: 'You do not have approved access to this flat.' });
    }

    // Update active context and role on User based on target flat's Building Admin access (primary owner / flat owner only)
    const updatePayload = { flatId: mapping.flatId, societyId: mapping.societyId };
    const isOwnerOnTargetFlat =
      isUserPrimaryOwner({ user: currentUser, flat: mapping.flat, mapping }) ||
      mapping.role === 'OWNER';
    if (mapping.flat?.isBuildingAdmin && isOwnerOnTargetFlat) {
      updatePayload.role = 'ADMIN';
    } else {
      updatePayload.role = 'OWNER';
    }

    await User.update(
      updatePayload,
      { where: { id: userId } }
    );

    // Fetch updated user details
    const updatedUser = await User.findByPk(userId, {
      attributes: { exclude: ['password'] },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city', 'address'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'committeeRole', 'isBuildingAdmin'] },
      ],
    });

    // Generate fresh JWT token
    const token = generateToken(updatedUser.toJSON());

    res.json({
      success: true,
      message: `Active flat switched to Flat ${mapping.flat.flatNumber} in ${mapping.society.name}.`,
      data: {
        user: updatedUser,
        token
      }
    });
  } catch (err) {
    console.error('SwitchFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── POST /api/auth/add-flat ──────────────────────────────────────────────────
const addFlat = async (req, res) => {
  try {
    const { userId } = req.user;
    const {
      flatId,
      societyId,
      buildingCode,
      flatNumber,
      wing,
      preferredApprovalTarget,
      approvalTarget,
    } = req.body;

    if (!flatId && ((!buildingCode && !societyId) || !flatNumber)) {
      return res.status(400).json({
        success: false,
        message: 'Please select a flat from the building architecture (flatId or buildingCode + flatNumber required).',
      });
    }

    let society = null;
    let flat = null;

    if (flatId) {
      flat = await Flat.findByPk(flatId, {
        include: [{ model: Society, as: 'society' }],
      });
      if (!flat) {
        return res.status(404).json({
          success: false,
          message: 'Selected flat was not found in the building architecture.',
        });
      }
      society = flat.society || (await Society.findByPk(flat.societyId));
    } else {
      if (societyId) {
        society = await Society.findByPk(societyId);
      } else if (buildingCode) {
        society = await Society.findOne({ where: { buildingCode: String(buildingCode).trim() } });
      }
      if (!society) {
        return res.status(404).json({ success: false, message: 'Building not found.' });
      }

      const cleanFlatNo = String(flatNumber).trim();
      const cleanWing = wing && String(wing).trim().length > 0 ? String(wing).trim() : 'Main';
      flat = await Flat.findOne({
        where: {
          societyId: society.id,
          flatNumber: cleanFlatNo,
          wing: cleanWing,
        },
      });
      if (!flat) {
        return res.status(404).json({
          success: false,
          message: `Flat ${cleanFlatNo} (Wing ${cleanWing}) does not exist in ${society.name}. Please select an existing flat from the building architecture.`,
        });
      }
    }

    if (!society) {
      return res.status(404).json({ success: false, message: 'Building not found.' });
    }

    if (!flat.isActive) {
      return res.status(400).json({
        success: false,
        message: `Flat ${flat.flatNumber} (Wing ${flat.wing}) is currently inactive.`,
      });
    }

    // 3. Verify if already linked (allow re-requesting only if previously REJECTED)
    const existingMapping = await UserFlat.findOne({ where: { userId, flatId: flat.id } });
    if (existingMapping && existingMapping.status !== 'REJECTED') {
      return res.status(409).json({
        success: false,
        message: `A join request for Flat ${flat.flatNumber} (Wing ${flat.wing}) in ${society.name} is already registered with status: ${existingMapping.status}.`,
      });
    }

    // 4. Enforce maxAccounts & resolve approval target (FLAT_OWNER vs BUILDING_ADMIN)
    const approvedMappings = await UserFlat.findAll({
      where: { flatId: flat.id, status: 'APPROVED' },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'phone'] }],
    });
    const maxAccounts = flat.maxAccounts || 5;
    if (approvedMappings.length >= maxAccounts) {
      return res.status(400).json({
        success: false,
        message: `Flat ${flat.flatNumber} (Wing ${flat.wing}) has reached its maximum accounts limit (${maxAccounts}).`,
      });
    }

    const currentUser = await User.findByPk(userId);
    const chosenTarget = preferredApprovalTarget || approvalTarget;
    const policy = resolveJoinApprovalPolicy({
      flat,
      applicantPhone: currentUser?.phone,
      approvedMappings,
      preferredApprovalTarget: chosenTarget,
    });

    const applicantDisplayName = currentUser?.name || 'Resident';
    const primaryOwnerName = approvedMappings[0]?.user?.name || flat.ownerName || 'Flat Owner';
    const requestNotes = policy.isOwnerPhoneMatch
      ? 'Auto-approved: Phone matches registered Flat Owner contact.'
      : policy.approvalTarget === 'FLAT_OWNER'
        ? `Join request by ${applicantDisplayName} for Flat ${flat.flatNumber} (Wing ${flat.wing}). Pending Flat Owner approval (${primaryOwnerName}).`
        : policy.hasFlatOwner
          ? `Join request by ${applicantDisplayName} for Flat ${flat.flatNumber} (Wing ${flat.wing}). Applicant requested Building Admin approval.`
          : `Join request by ${applicantDisplayName} for Flat ${flat.flatNumber} (Wing ${flat.wing}). No flat owner phone registered — pending Building Admin approval.`;

    if (existingMapping && existingMapping.status === 'REJECTED') {
      existingMapping.role = policy.isPrimaryOwner ? 'OWNER' : 'RESIDENT';
      existingMapping.status = policy.status;
      existingMapping.approvalTarget = policy.approvalTarget;
      existingMapping.isPrimaryOwner = policy.isPrimaryOwner;
      existingMapping.notes = requestNotes;
      existingMapping.approvalDate = policy.autoApproved ? new Date() : null;
      existingMapping.approvedById = null;
      await existingMapping.save();
    } else {
      await UserFlat.create({
        userId,
        flatId: flat.id,
        societyId: society.id,
        role: policy.isPrimaryOwner ? 'OWNER' : 'RESIDENT',
        status: policy.status,
        approvalTarget: policy.approvalTarget,
        isPrimaryOwner: policy.isPrimaryOwner,
        notes: requestNotes,
        approvalDate: policy.autoApproved ? new Date() : null,
      });
    }

    if (policy.autoApproved) {
      if (currentUser && !currentUser.flatId) {
        currentUser.flatId = flat.id;
        currentUser.societyId = society.id;
        await currentUser.save();
      }
      await flat.update({
        isAppRegistered: true,
        ownerName: flat.ownerName || currentUser?.name || null,
      });
    }

    res.status(201).json({
      success: true,
      message: policy.autoApproved
        ? `🎉 Flat ${flat.flatNumber} (Wing ${flat.wing}) matches registered owner contact! Your account is instantly verified and approved.`
        : policy.approvalTarget === 'FLAT_OWNER'
          ? `Join request for Flat ${flat.flatNumber} (Wing ${flat.wing}) submitted as ${applicantDisplayName}. Pending approval from the Flat Owner.`
          : `Join request for Flat ${flat.flatNumber} (Wing ${flat.wing}) submitted as ${applicantDisplayName}. Pending approval from Building Admin.`,
      data: {
        flatId: flat.id,
        flatNo: flat.flatNumber,
        wing: flat.wing,
        floor: flat.floor,
        floorName: flat.floorName,
        unitType: flat.type || 'FLAT',
        buildingName: society.name,
        buildingCode: society.buildingCode,
        city: society.city,
        approvalStatus: policy.status,
        approvalTarget: policy.approvalTarget,
        isPrimaryOwner: policy.isPrimaryOwner,
        applicantName: applicantDisplayName,
      },
    });
  } catch (err) {
    console.error('AddFlat error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── ADMIN ENDPOINTS ────────────────────────────────────────────────────────
const getPendingRequests = async (req, res) => {
  try {
    const { societyId, role } = req.user;
    if (role !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'Only admins can view pending requests.' });
    }

    // Building Admin ONLY sees requests for flats without a registered Flat Owner (approvalTarget = BUILDING_ADMIN)
    const pending = await UserFlat.findAll({
      where: {
        societyId,
        status: 'PENDING',
        approvalTarget: 'BUILDING_ADMIN',
      },
      include: [
        { model: User, as: 'user', attributes: ['id', 'name', 'email', 'phone'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing', 'ownerName', 'ownerPhone', 'maxAccounts'] },
      ],
      order: [['createdAt', 'DESC']],
    });

    const enriched = await Promise.all(pending.map(async (p) => {
      const pObj = p.toJSON();
      if (pObj.flatId) {
        const approvedUsers = await UserFlat.findAll({
          where: { flatId: pObj.flatId, status: 'APPROVED' },
          include: [{ model: User, as: 'user', attributes: ['id', 'name', 'phone', 'email'] }],
        });
        const totalAccounts = await UserFlat.count({ where: { flatId: pObj.flatId } });
        pObj.totalAccounts = totalAccounts;
        pObj.existingResidents = approvedUsers.map(u => u.user?.name || 'Resident').filter(Boolean);
        pObj.isAdditionalAccount = approvedUsers.length > 0;
        pObj.primaryResidentName = approvedUsers[0]?.user?.name || pObj.flat?.ownerName || 'Unassigned';
        pObj.maxAccounts = pObj.flat?.maxAccounts || 5;
      }
      return pObj;
    }));

    res.json({ success: true, count: enriched.length, data: enriched });
  } catch (err) {
    console.error('getPendingRequests error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

const approveRequest = async (req, res) => {
  try {
    const { societyId, role } = req.user;
    if (role !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'Only admins can approve requests.' });
    }

    const { userFlatId } = req.params;
    const mapping = await UserFlat.findByPk(userFlatId);
    if (!mapping) {
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    if (mapping.societyId !== societyId) {
      return res.status(403).json({ success: false, message: 'You do not have access to approve this request.' });
    }

    if (mapping.approvalTarget && mapping.approvalTarget !== 'BUILDING_ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'This request must be approved by the Flat Owner, not Building Admin.',
      });
    }

    // If flat has no primary owner yet, promote this admin-approved user to Primary Flat Owner
    const flat = await Flat.findByPk(mapping.flatId);
    const existingPrimary = await UserFlat.findOne({
      where: { flatId: mapping.flatId, status: 'APPROVED', isPrimaryOwner: true },
    });
    const shouldPromotePrimary = !existingPrimary && !normalizePhone(flat?.ownerPhone);

    mapping.status = 'APPROVED';
    mapping.approvalDate = new Date();
    mapping.approvedById = req.user.userId;
    if (shouldPromotePrimary) {
      mapping.role = 'OWNER';
      mapping.isPrimaryOwner = true;
    }
    await mapping.save();

    // Set User's active flatId/societyId if they don't have one active yet
    const user = await User.findByPk(mapping.userId);
    if (user && !user.flatId) {
      user.flatId = mapping.flatId;
      user.societyId = mapping.societyId;
      await user.save();
    }

    if (flat && shouldPromotePrimary) {
      await flat.update({
        ownerPhone: flat.ownerPhone || normalizePhone(user?.phone),
        ownerName: flat.ownerName || user?.name || null,
        isAppRegistered: true,
      });
      if (typeof UserFlat.update === 'function') {
        await UserFlat.update(
          { approvalTarget: 'FLAT_OWNER' },
          { where: { flatId: mapping.flatId, status: 'PENDING' } }
        );
      }
    }

    res.json({ success: true, message: 'Request approved successfully.' });
  } catch (err) {
    console.error('approveRequest error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

const rejectRequest = async (req, res) => {
  try {
    const { societyId, role } = req.user;
    if (role !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'Only admins can reject requests.' });
    }

    const { userFlatId } = req.params;
    const mapping = await UserFlat.findByPk(userFlatId);
    if (!mapping) {
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    if (mapping.societyId !== societyId) {
      return res.status(403).json({ success: false, message: 'You do not have access to reject this request.' });
    }

    if (mapping.approvalTarget && mapping.approvalTarget !== 'BUILDING_ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'This request must be handled by the Flat Owner, not Building Admin.',
      });
    }

    mapping.status = 'REJECTED';
    await mapping.save();

    res.json({ success: true, message: 'Request rejected successfully.' });
  } catch (err) {
    console.error('rejectRequest error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── FLAT OWNER APPROVAL & MEMBER MANAGEMENT ENDPOINTS ────────────────────────
const _getOwnedFlatMappings = async (userId) => {
  const user = await User.findByPk(userId, { attributes: ['id', 'name', 'phone'] });
  if (!user) return { user: null, ownedMappings: [] };

  const approvedMappings = await UserFlat.findAll({
    where: { userId, status: 'APPROVED' },
    include: [{ model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing', 'ownerPhone', 'ownerName', 'maxAccounts'] }],
  });

  const ownedMappings = approvedMappings.filter((m) =>
    isUserPrimaryOwner({ user, flat: m.flat, mapping: m })
  );
  return { user, ownedMappings };
};

const getFlatPendingRequests = async (req, res) => {
  try {
    const { userId } = req.user;
    const { ownedMappings } = await _getOwnedFlatMappings(userId);
    const ownedFlatIds = ownedMappings.map((m) => m.flatId).filter(Boolean);

    if (ownedFlatIds.length === 0) {
      return res.json({ success: true, count: 0, data: [] });
    }

    const pending = await UserFlat.findAll({
      where: {
        flatId: { [Op.in]: ownedFlatIds },
        status: 'PENDING',
        approvalTarget: 'FLAT_OWNER',
      },
      include: [
        { model: User, as: 'user', attributes: ['id', 'name', 'email', 'phone'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing', 'ownerName', 'ownerPhone', 'maxAccounts'] },
      ],
      order: [['createdAt', 'DESC']],
    });

    res.json({ success: true, count: pending.length, data: pending });
  } catch (err) {
    console.error('getFlatPendingRequests error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

const approveFlatMemberRequest = async (req, res) => {
  try {
    const { userId } = req.user;
    const { userFlatId } = req.params;

    const mapping = await UserFlat.findByPk(userFlatId, {
      include: [{ model: Flat, as: 'flat' }],
    });
    if (!mapping) {
      return res.status(404).json({ success: false, message: 'Join request not found.' });
    }

    const caller = await User.findByPk(userId, { attributes: ['id', 'phone'] });
    const callerMapping = await UserFlat.findOne({
      where: { userId, flatId: mapping.flatId, status: 'APPROVED' },
    });

    if (!isUserPrimaryOwner({ user: caller, flat: mapping.flat, mapping: callerMapping })) {
      return res.status(403).json({
        success: false,
        message: 'Only the Primary Flat Owner can approve join requests for this flat.',
      });
    }

    const approvedCount = await UserFlat.count({
      where: { flatId: mapping.flatId, status: 'APPROVED' },
    });
    const maxAccounts = mapping.flat?.maxAccounts || 5;
    if (approvedCount >= maxAccounts) {
      return res.status(400).json({
        success: false,
        message: `Flat has reached its maximum accounts limit (${maxAccounts}).`,
      });
    }

    mapping.status = 'APPROVED';
    mapping.approvalDate = new Date();
    mapping.approvedById = userId;
    mapping.isPrimaryOwner = false;
    await mapping.save();

    const applicant = await User.findByPk(mapping.userId);
    if (applicant && !applicant.flatId) {
      applicant.flatId = mapping.flatId;
      applicant.societyId = mapping.societyId;
      await applicant.save();
    }

    res.json({ success: true, message: 'Flat member request approved successfully.' });
  } catch (err) {
    console.error('approveFlatMemberRequest error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

const rejectFlatMemberRequest = async (req, res) => {
  try {
    const { userId } = req.user;
    const { userFlatId } = req.params;

    const mapping = await UserFlat.findByPk(userFlatId, {
      include: [{ model: Flat, as: 'flat' }],
    });
    if (!mapping) {
      return res.status(404).json({ success: false, message: 'Join request not found.' });
    }

    const caller = await User.findByPk(userId, { attributes: ['id', 'phone'] });
    const callerMapping = await UserFlat.findOne({
      where: { userId, flatId: mapping.flatId, status: 'APPROVED' },
    });

    if (!isUserPrimaryOwner({ user: caller, flat: mapping.flat, mapping: callerMapping })) {
      return res.status(403).json({
        success: false,
        message: 'Only the Primary Flat Owner can reject join requests for this flat.',
      });
    }

    mapping.status = 'REJECTED';
    await mapping.save();

    res.json({ success: true, message: 'Flat member request rejected.' });
  } catch (err) {
    console.error('rejectFlatMemberRequest error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

const getMyFlatMembers = async (req, res) => {
  try {
    const { userId } = req.user;
    const { flatId } = req.params;

    const caller = await User.findByPk(userId, { attributes: ['id', 'phone'] });
    const callerMapping = await UserFlat.findOne({
      where: { userId, flatId, status: 'APPROVED' },
      include: [{ model: Flat, as: 'flat' }],
    });
    if (!callerMapping) {
      return res.status(403).json({ success: false, message: 'You do not have access to this flat.' });
    }

    const isOwner = isUserPrimaryOwner({ user: caller, flat: callerMapping.flat, mapping: callerMapping });
    const members = await UserFlat.findAll({
      where: { flatId },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'phone', 'email'] }],
      order: [['createdAt', 'ASC']],
    });

    const formatted = members.map((m) => ({
      userFlatId: m.id,
      userId: m.userId,
      name: m.user?.name || 'Resident',
      phone: m.user?.phone || '',
      email: m.user?.email || '',
      role: m.role,
      status: m.status,
      approvalTarget: m.approvalTarget,
      isPrimaryOwner: isUserPrimaryOwner({ user: m.user, flat: callerMapping.flat, mapping: m }),
      notes: m.notes || '',
      joinedAt: m.createdAt,
    }));

    res.json({
      success: true,
      isPrimaryOwner: isOwner,
      maxAccounts: callerMapping.flat?.maxAccounts || 5,
      data: formatted,
    });
  } catch (err) {
    console.error('getMyFlatMembers error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

const unlinkMyFlatMember = async (req, res) => {
  try {
    const { userId } = req.user;
    const { flatId, userFlatId } = req.params;

    const caller = await User.findByPk(userId, { attributes: ['id', 'phone'] });
    const callerMapping = await UserFlat.findOne({
      where: { userId, flatId, status: 'APPROVED' },
      include: [{ model: Flat, as: 'flat' }],
    });
    if (!isUserPrimaryOwner({ user: caller, flat: callerMapping?.flat, mapping: callerMapping })) {
      return res.status(403).json({
        success: false,
        message: 'Only the Primary Flat Owner can remove members from this flat.',
      });
    }

    const target = await UserFlat.findOne({
      where: { id: userFlatId, flatId },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'phone', 'flatId'] }],
    });
    if (!target) {
      return res.status(404).json({ success: false, message: 'Member not found on this flat.' });
    }
    if (target.userId === userId || target.isPrimaryOwner) {
      return res.status(400).json({ success: false, message: 'Cannot remove the Primary Flat Owner.' });
    }

    const targetUserId = target.userId;
    const targetName = target.user?.name || 'Member';
    await target.destroy();

    if (target.user && target.user.flatId === flatId) {
      const remaining = await UserFlat.findOne({ where: { userId: targetUserId, status: 'APPROVED' } });
      await User.update(
        { flatId: remaining ? remaining.flatId : null },
        { where: { id: targetUserId } }
      );
    }

    res.json({ success: true, message: `${targetName} removed from this flat.` });
  } catch (err) {
    console.error('unlinkMyFlatMember error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

// ─── POST /api/auth/otp-login ──────────────────────────────────────────
const otpLogin = async (req, res) => {
  try {
    const rawPhone = req.body.phone || req.body.mobile;
    const phone = rawPhone ? String(rawPhone).trim() : '';
    const { otp, buildingCode, societyId, flatNumber, wing, name } = req.body;

    if (!phone || otp === undefined || otp === null || String(otp).trim() === '') {
      return res.status(400).json({ success: false, message: 'phone and otp are required.' });
    }

    if (String(otp).trim() !== '0000') {
      return res.status(401).json({ success: false, message: 'Invalid OTP code.' });
    }

    // Auto-seed demo accounts if demo test numbers are used and database was wiped
    if (['9876543210', '8888888888', '7777777777'].includes(phone)) {
      const demoExists = await User.findOne({ where: { phone } });
      if (!demoExists) {
        try {
          const { seedDemoDatabase } = require('../seeder');
          await seedDemoDatabase(false);
        } catch (seedErr) {
          console.error('Auto demo seed on otpLogin error:', seedErr.message);
        }
      }
    }

    // Find user by phone (matching exact OR normalized 10-digit Indian phone variants)
    const normPhone = normalizePhone(phone);
    const phoneCandidates = Array.from(
      new Set([
        phone,
        normPhone,
        normPhone.length === 10 ? `+91${normPhone}` : null,
        normPhone.length === 10 ? `+91 ${normPhone}` : null,
        normPhone.length === 10 ? `0${normPhone}` : null,
      ].filter(Boolean))
    );
    let user = await User.findOne({
      where: phoneCandidates.length > 1 ? { phone: { [Op.in]: phoneCandidates } } : { phone },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'ownerPhone', 'committeeRole', 'isBuildingAdmin'] },
      ]
    });

    let message = 'Login successful.';

    if (user) {
      // Check if user's phone matches ANY pre-registered flat ownerPhone across ALL societies
      await _syncUserPhoneOwnedFlats(user);
      if (typeof user.reload === 'function') {
        await user.reload({
          include: [
            { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
            { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'ownerPhone', 'committeeRole', 'isBuildingAdmin'] },
          ],
        });
      }
    } else {
      // Check if this mobile number is pre-registered on any flat in Neon DB (with normalized phone matching)
      const preRegisteredFlats = await _findPhoneMatchedFlats(phone);

      if (preRegisteredFlats.length > 0) {
        const primaryFlat = preRegisteredFlats.find((f) => f.isBuildingAdmin) || preRegisteredFlats[0];
        const hashedPassword = await bcrypt.hash('password123', 12);
        const residentName = name || primaryFlat.ownerName || `Resident ${phone.slice(-4)}`;
        const userRole = primaryFlat.isBuildingAdmin ? 'ADMIN' : 'OWNER';

        user = await User.create({
          name: residentName,
          email: `user.${phone}@maintainx.com`,
          password: hashedPassword,
          phone,
          role: userRole,
          societyId: primaryFlat.societyId,
          flatId: primaryFlat.id,
        });

        for (const pf of preRegisteredFlats) {
          await UserFlat.create({
            userId: user.id,
            flatId: pf.id,
            societyId: pf.societyId,
            role: 'OWNER',
            status: 'APPROVED',
            approvalTarget: 'BUILDING_ADMIN',
            isPrimaryOwner: true,
            approvalDate: new Date(),
            notes: 'Auto-approved: Phone matches pre-registered flat owner phone.',
          });
          await pf.update({ isAppRegistered: true });
        }
        message = `Welcome! Your mobile number was pre-verified and linked to Flat ${primaryFlat.flatNumber} with immediate approval.`;
      } else {
        const cleanFlatNo = flatNumber ? String(flatNumber).trim() : null;
        const bCode = buildingCode ? String(buildingCode).trim() : null;

        if (!cleanFlatNo || (!societyId && !bCode)) {
          // For now, authenticate any mobile number when OTP is 0000 without requiring flat/building upfront
          const hashedPassword = await bcrypt.hash('password123', 12);
          const sanitizedDigits = phone.replace(/[^a-zA-Z0-9]/g, '') || String(Date.now());
          let candidateEmail = `user.${sanitizedDigits}@maintainx.com`;
          const existingEmail = await User.findOne({ where: { email: candidateEmail } });
          if (existingEmail) {
            candidateEmail = `user.${sanitizedDigits}.${Date.now()}@maintainx.com`;
          }
          const residentName = name || `Resident ${sanitizedDigits.slice(-4)}`;

          user = await User.create({
            name: residentName,
            email: candidateEmail,
            password: hashedPassword,
            phone,
            role: 'OWNER',
            societyId: null,
            flatId: null,
          });
        } else {
          // Resolve society
          let society = null;
          if (societyId) {
            society = await Society.findByPk(societyId);
          } else if (bCode) {
            society = await Society.findOne({ where: { buildingCode: bCode } });
          }

          if (!society) {
            return res.status(404).json({
              success: false,
              message: 'Building not found for the provided buildingCode or societyId.',
            });
          }

          const cleanWing = (wing && String(wing).trim()) || 'Main';

          // Find or create flat
          let flat = await Flat.findOne({
            where: {
              societyId: society.id,
              flatNumber: cleanFlatNo,
              wing: cleanWing,
            },
          });

          if (!flat) {
            flat = await Flat.create({
              societyId: society.id,
              flatNumber: cleanFlatNo,
              wing: cleanWing,
              floor: 1,
              type: 'FLAT',
              isActive: true,
            });
          }

          const existingApproved = await UserFlat.findAll({
            where: { flatId: flat.id, status: 'APPROVED' },
          });
          const policy = resolveJoinApprovalPolicy({
            flat,
            applicantPhone: phone,
            approvedMappings: existingApproved,
          });
          const userRole = (flat.isBuildingAdmin && policy.isOwnerPhoneMatch) ? 'ADMIN' : 'OWNER';

          const hashedPassword = await bcrypt.hash('password123', 12);
          const suffix = phone.slice(-4);
          const residentName = name || (flat.ownerName ? flat.ownerName : `Resident ${suffix}`);

          user = await User.create({
            name: residentName,
            email: `user.${phone}@maintainx.com`,
            password: hashedPassword,
            phone,
            role: userRole,
            societyId: society.id,
            flatId: policy.autoApproved ? flat.id : null,
          });

          await UserFlat.create({
            userId: user.id,
            flatId: flat.id,
            societyId: society.id,
            role: policy.isPrimaryOwner ? 'OWNER' : 'RESIDENT',
            status: policy.status,
            approvalTarget: policy.approvalTarget,
            isPrimaryOwner: policy.isPrimaryOwner,
            approvalDate: policy.autoApproved ? new Date() : null,
            notes: policy.isOwnerPhoneMatch
              ? 'Auto-approved: Mobile matches pre-registered flat owner phone.'
              : policy.approvalTarget === 'FLAT_OWNER'
                ? 'Resident registration via OTP (pending Flat Owner approval)'
                : 'Resident registration via OTP (pending Building Admin approval)',
          });

          if (policy.autoApproved) {
            await flat.update({ isAppRegistered: true });
          }

          message = policy.autoApproved
            ? `Account verified and linked to Flat ${flat.flatNumber} without admin approval (Owner Mobile Match).`
            : policy.approvalTarget === 'FLAT_OWNER'
              ? `Account created. Join request for Flat ${flat.flatNumber} is pending approval from the Flat Owner.`
              : `Account created. Join request for Flat ${flat.flatNumber} is pending approval from the Building Admin.`;
        }
      }
    }

    const safeUser = user.toJSON();
    delete safeUser.password;
    const token = generateToken(safeUser);

    res.json({ success: true, message, data: { user: safeUser, token } });
  } catch (err) {
    console.error('otpLogin error:', err);
    res.status(500).json({ success: false, message: err.message || 'Internal server error.' });
  }
};

module.exports = {
  register,
  login,
  getMe,
  updateMe,
  getMyFlats,
  switchFlat,
  addFlat,
  getPendingRequests,
  approveRequest,
  rejectRequest,
  getFlatPendingRequests,
  approveFlatMemberRequest,
  rejectFlatMemberRequest,
  getMyFlatMembers,
  unlinkMyFlatMember,
  otpLogin
};
