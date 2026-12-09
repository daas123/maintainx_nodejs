const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { User, Society, Flat, UserFlat, MaintenanceBill } = require('../models');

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

      // Determine approval requirement:
      // If flat has pre-registered owner phone matching the applicant's mobile number, auto-approve immediately!
      const cleanPhone = phone ? String(phone).trim() : null;
      const isOwnerPhoneMatch = Boolean(
        cleanPhone && flat.ownerPhone && cleanPhone === String(flat.ownerPhone).trim()
      );
      const isManualPreApproved = isOwnerPhoneMatch || flat.registrationSource === 'ADMIN_MANUAL';

      const requiresAdminApproval = isOwnerPhoneMatch ? false : (existingApprovedUsers.length > 0 && !isManualPreApproved);

      // Auto-elevate to ADMIN if flat has building admin clearance
      const finalRole = (flat.isBuildingAdmin && isOwnerPhoneMatch) ? 'ADMIN' : normalizedRole;

      flatId = flat.id;

      const hashedPassword = await bcrypt.hash(password, 12);
      const user = await User.create({
        name,
        email,
        password: hashedPassword,
        phone: phone || null,
        role: finalRole,
        societyId: resolvedSocietyId,
        // If requires approval, flatId is null until admin approves
        flatId: requiresAdminApproval ? null : flatId,
      });

      const existingResidentName = existingApprovedUsers[0]?.user?.name || flat.ownerName || 'Existing Resident';
      const requestNotes = requiresAdminApproval
        ? `Additional resident account request on Flat ${cleanFlatNo} (${cleanWing}). Flat already occupied by ${existingResidentName}.`
        : (isOwnerPhoneMatch
            ? `Pre-approved without admin intervention (Mobile matched registered flat owner).`
            : (isManualPreApproved ? `Pre-approved by Admin manual registration.` : `Primary registered resident for Flat ${cleanFlatNo}.`));

      await UserFlat.create({
        userId: user.id,
        flatId: flatId,
        societyId: resolvedSocietyId,
        role: finalRole === 'ADMIN' ? 'OWNER' : finalRole,
        status: requiresAdminApproval ? 'PENDING' : 'APPROVED',
        notes: requestNotes,
        approvalDate: requiresAdminApproval ? null : new Date(),
      });

      // If primary resident or auto-approved owner, mark flat as app registered
      if (!requiresAdminApproval) {
        await flat.update({
          ownerName: flat.ownerName || name,
          ownerPhone: flat.ownerPhone || (phone || null),
          isAppRegistered: true,
          residentType: finalRole === 'TENANT' ? 'TENANT' : 'OWNER',
          registrationSource: isManualPreApproved ? 'ADMIN_MANUAL' : 'APP_SELF',
        });
      }

      const safeUser = user.toJSON();
      delete safeUser.password;
      const token = generateToken(safeUser);

      if (requiresAdminApproval) {
        return res.status(201).json({
          success: true,
          requiresApproval: true,
          approvalStatus: 'PENDING',
          message: `Flat ${cleanFlatNo} (${cleanWing}) is already registered by ${existingResidentName}. Since an active resident is already attached, your account requires Admin approval before you can access this flat.`,
          data: {
            user: safeUser,
            token,
            approvalStatus: 'PENDING',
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

    // Check if user's phone matches any pre-registered flat ownerPhone
    if (user.phone && user.role !== 'SUPER_ADMIN') {
      const cleanPhone = String(user.phone).trim();
      const matchedFlats = await Flat.findAll({
        where: {
          societyId: user.societyId,
          ownerPhone: cleanPhone,
        },
      });

      for (const mf of matchedFlats) {
        const [mapping, created] = await UserFlat.findOrCreate({
          where: { userId: user.id, flatId: mf.id },
          defaults: {
            societyId: mf.societyId,
            role: 'OWNER',
            status: 'APPROVED',
            approvalDate: new Date(),
            notes: 'Auto-approved: Phone matches pre-registered flat owner mobile number.',
          },
        });
        if (!created && mapping.status === 'PENDING') {
          mapping.status = 'APPROVED';
          mapping.approvalDate = new Date();
          await mapping.save();
        }
        if (mf.isBuildingAdmin && user.role !== 'ADMIN') {
          user.role = 'ADMIN';
          await user.save();
          safeUser.role = 'ADMIN';
        }
        if (!user.flatId) {
          user.flatId = mf.id;
          await user.save();
        }
      }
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
        { model: Society, as: 'society', attributes: ['id', 'name', 'city', 'address'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'committeeRole', 'isBuildingAdmin'] },
      ],
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    res.json({ success: true, data: user });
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
    const currentUser = await User.findByPk(userId);
    if (!currentUser) return res.status(404).json({ success: false, message: 'User not found.' });

    const mappings = await UserFlat.findAll({
      where: { userId },
      include: [
        {
          model: Flat,
          as: 'flat',
          attributes: ['id', 'flatNumber', 'wing', 'floor', 'type', 'isActive', 'committeeRole', 'isBuildingAdmin'],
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

      formattedFlats.push({
        flatId: m.flatId,
        flatNo: m.flat ? m.flat.flatNumber : 'N/A',
        buildingName: m.society ? m.society.name : 'Unknown Building',
        buildingCode: m.society ? m.society.buildingCode : '',
        city: m.society ? m.society.city : '',
        address: m.society ? m.society.address : '',
        dues: duesAmount,
        dueDateText,
        status,
        approvalStatus: m.status,
        currentDues,
        arrears,
        arrearsMonth,
        outstandingDetails,
        role: m.role,
        committeeRole: m.flat?.committeeRole || 'SOCIETY_MEMBER',
        isBuildingAdmin: Boolean(m.flat?.isBuildingAdmin),
        isActive: isCurrentlyActive,
      });
    }

    res.json({ success: true, count: formattedFlats.length, data: formattedFlats });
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

    // Verify user owns/is linked to this flat
    const mapping = await UserFlat.findOne({
      where: { userId, flatId },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'committeeRole', 'isBuildingAdmin'] },
      ]
    });

    if (!mapping) {
      return res.status(403).json({ success: false, message: 'You do not have access to this flat.' });
    }

    // Update active context and role on User based on target flat's Building Admin access
    const currentUser = await User.findByPk(userId, { attributes: ['id', 'role', 'flatId'] });
    const updatePayload = { flatId: mapping.flatId, societyId: mapping.societyId };
    if (mapping.flat?.isBuildingAdmin) {
      updatePayload.role = 'ADMIN';
    } else if (currentUser?.flatId) {
      // Only demote flat-bound users when switching to a non-admin flat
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
    const { buildingCode, flatNumber, wing, ownerName } = req.body;

    if (!buildingCode || !flatNumber) {
      return res.status(400).json({ success: false, message: 'buildingCode and flatNumber are required.' });
    }

    // 1. Verify building code / society
    const society = await Society.findOne({ where: { buildingCode } });
    if (!society) {
      return res.status(404).json({ success: false, message: 'Building with this code not found.' });
    }

    // 2. Find or create the flat in that society (wing-specific)
    const [flat, created] = await Flat.findOrCreate({
      where: {
        societyId: society.id,
        flatNumber: String(flatNumber),
        wing: wing || 'Main'
      },
      defaults: {
        isActive: true,
        floor: 1,
        type: 'FLAT'
      }
    });

    // 3. Verify if already linked
    const existingMapping = await UserFlat.findOne({ where: { userId, flatId: flat.id } });
    if (existingMapping) {
      return res.status(409).json({
        success: false,
        message: `A join request for Flat ${flatNumber} (Wing ${flat.wing}) in ${society.name} is already registered with status: ${existingMapping.status}.`
      });
    }

    // 4. Check if flat was pre-registered / whitelisted by admin
    const currentUser = await User.findByPk(userId);
    const isPreApproved = (flat.ownerPhone && currentUser?.phone && flat.ownerPhone === currentUser.phone) ||
                          (flat.registrationSource === 'ADMIN_MANUAL');
    const initialStatus = isPreApproved ? 'APPROVED' : 'PENDING';

    await UserFlat.create({
      userId,
      flatId: flat.id,
      societyId: society.id,
      role: flat.residentType === 'TENANT' ? 'RESIDENT' : 'OWNER',
      status: initialStatus
    });

    if (isPreApproved) {
      if (currentUser && !currentUser.flatId) {
        currentUser.flatId = flat.id;
        currentUser.societyId = society.id;
        await currentUser.save();
      }
      await flat.update({ isAppRegistered: true });
    }

    // 5. Update owner name on User model if provided
    if (ownerName) {
      await User.update({ name: ownerName }, { where: { id: userId } });
    }

    res.status(201).json({
      success: true,
      message: isPreApproved
          ? `🎉 Flat ${flatNumber} matches admin pre-registration record! Your account is instantly verified and approved.`
          : `Join request for Flat ${flatNumber} (Wing ${flat.wing}) in ${society.name} submitted successfully. Approval is pending from the committee head.`,
      data: {
        flatId: flat.id,
        flatNo: flat.flatNumber,
        wing: flat.wing,
        buildingName: society.name,
        buildingCode: society.buildingCode,
        city: society.city,
        approvalStatus: initialStatus
      }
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

    const pending = await UserFlat.findAll({
      where: { societyId, status: 'PENDING' },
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

    mapping.status = 'APPROVED';
    mapping.approvalDate = new Date();
    mapping.approvedById = req.user.userId;
    await mapping.save();

    // Set User's active flatId/societyId if they don't have one active yet
    const user = await User.findByPk(mapping.userId);
    if (user && !user.flatId) {
      user.flatId = mapping.flatId;
      user.societyId = mapping.societyId;
      await user.save();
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

    mapping.status = 'REJECTED';
    await mapping.save();

    res.json({ success: true, message: 'Request rejected successfully.' });
  } catch (err) {
    console.error('rejectRequest error:', err);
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

    // Find user by phone
    let user = await User.findOne({
      where: { phone },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing', 'ownerPhone', 'committeeRole', 'isBuildingAdmin'] },
      ]
    });

    let message = 'Login successful.';

    if (user) {
      // If user exists, check if their phone matches any pre-registered flat owner phone
      const matchedFlats = await Flat.findAll({
        where: user.societyId
          ? { societyId: user.societyId, ownerPhone: phone }
          : { ownerPhone: phone },
      });

      if (matchedFlats.length > 0 && !user.societyId) {
        user.societyId = matchedFlats[0].societyId;
        user.flatId = user.flatId || matchedFlats[0].id;
        await user.save();
      }

      for (const mf of matchedFlats) {
        const [mapping, created] = await UserFlat.findOrCreate({
          where: { userId: user.id, flatId: mf.id },
          defaults: {
            societyId: mf.societyId,
            role: 'OWNER',
            status: 'APPROVED',
            approvalDate: new Date(),
            notes: 'Auto-approved: Mobile matches pre-registered flat owner phone.',
          },
        });
        if (!created && mapping.status === 'PENDING') {
          mapping.status = 'APPROVED';
          mapping.approvalDate = new Date();
          await mapping.save();
        }
        if (mf.isBuildingAdmin && user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN') {
          user.role = 'ADMIN';
          await user.save();
        }
      }
    } else {
      // Check if this mobile number is pre-registered on any flat in Neon DB
      const preRegisteredFlats = await Flat.findAll({
        where: { ownerPhone: phone },
        include: [{ model: Society, as: 'society' }],
      });

      if (preRegisteredFlats.length > 0) {
        const primaryFlat = preRegisteredFlats[0];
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

          const isOwnerPhoneMatch = Boolean(
            flat.ownerPhone && phone && String(flat.ownerPhone).trim() === phone
          );
          const isPreApproved = isOwnerPhoneMatch || flat.registrationSource === 'ADMIN_MANUAL';
          const initialStatus = isPreApproved ? 'APPROVED' : 'PENDING';
          const userRole = (flat.isBuildingAdmin && isOwnerPhoneMatch) ? 'ADMIN' : 'OWNER';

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
            flatId: isPreApproved ? flat.id : null,
          });

          await UserFlat.create({
            userId: user.id,
            flatId: flat.id,
            societyId: society.id,
            role: userRole === 'ADMIN' ? 'OWNER' : userRole,
            status: initialStatus,
            approvalDate: isPreApproved ? new Date() : null,
            notes: isPreApproved
              ? 'Auto-approved: Mobile matches pre-registered flat owner phone.'
              : 'Resident registration via OTP (pending building approval)',
          });

          if (isPreApproved) {
            await flat.update({ isAppRegistered: true });
          }

          message = isPreApproved
            ? `Account verified and linked to Flat ${flat.flatNumber} without admin approval (Owner Mobile Match).`
            : `Resident account created and linked to Flat ${flat.flatNumber} in ${society.name}.`;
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
  otpLogin
};
