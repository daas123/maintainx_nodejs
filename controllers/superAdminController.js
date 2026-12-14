const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const {
  sequelize,
  Society,
  Flat,
  User,
  UserFlat,
  MaintenanceBill,
  Payment,
  Expense,
  Income,
  Notice,
  Rule,
  SuperAdminUser,
  SuperAdminAuditLog,
} = require('../models');
const { JWT_SECRET, recordAuditLog } = require('../middleware/superAdminAuth');
const {
  VALID_COMMITTEE_ROLES,
  KEY_OFFICE_BEARERS,
  syncFlatAdminUsers,
} = require('../services/committeeService');
const {
  normalizePhone,
  syncFlatOwnerPhoneSideEffects,
} = require('../services/flatApprovalService');
const {
  generateBillsForSociety,
  generateStatutoryBreakdown,
  ensureBreakdownWithFine,
} = require('./billController');

/**
 * Resolves a valid User.id inside a society for attribution on models whose FK references `users`,
 * returning null if the society has no users yet.
 */
const resolveSocietyActorUserId = async (societyId) => {
  const adminUser = await User.findOne({
    where: { societyId, role: 'ADMIN', isActive: true },
    attributes: ['id'],
  });
  if (adminUser) return adminUser.id;
  const anyUser = await User.findOne({
    where: { societyId },
    attributes: ['id'],
  });
  return anyUser ? anyUser.id : null;
};

// ─── Initial Seeder for Super Admin ───────────────────────────────────────────
const seedInitialSuperAdmin = async () => {
  try {
    const existing = await SuperAdminUser.findOne({ where: { email: 'superadmin@maintainx.com' } });
    if (!existing) {
      const hashedPassword = await bcrypt.hash('SuperAdmin@2026', 10);
      await SuperAdminUser.create({
        name: 'MaintainX Master Admin',
        email: 'superadmin@maintainx.com',
        phone: '9999999999',
        password: hashedPassword,
        role: 'SUPER_ADMIN',
        permissions: [
          'MANAGE_BUILDINGS',
          'MANAGE_FLATS',
          'MANAGE_RESIDENTS',
          'VIEW_FINANCIALS',
          'OVERRIDE_MAINTENANCE',
          'MANAGE_EXPENSES',
          'MANAGE_STAFF',
          'VIEW_AUDIT_LOGS',
        ],
        isActive: true,
      });
      console.log('✅ Default Master Super Admin seeded: superadmin@maintainx.com / SuperAdmin@2026');
    }

    // Also seed a demo Staff member with restricted permissions (No OVERRIDE_MAINTENANCE by default)
    const existingStaff = await SuperAdminUser.findOne({ where: { email: 'staff@maintainx.com' } });
    if (!existingStaff) {
      const hashedStaffPassword = await bcrypt.hash('Staff@2026', 10);
      await SuperAdminUser.create({
        name: 'Demo Support Employee',
        email: 'staff@maintainx.com',
        phone: '8888888880',
        password: hashedStaffPassword,
        role: 'SUPPORT_STAFF',
        // Notice: 'OVERRIDE_MAINTENANCE' is NOT in the default permissions
        permissions: [
          'MANAGE_BUILDINGS',
          'MANAGE_FLATS',
          'MANAGE_RESIDENTS',
          'VIEW_FINANCIALS',
          'VIEW_AUDIT_LOGS',
        ],
        isActive: true,
      });
      console.log('✅ Demo Staff seeded (Read/Ops without Override): staff@maintainx.com / Staff@2026');
    }
  } catch (err) {
    console.error('Error seeding initial super admin:', err.message);
  }
};

// ─── Authentication ───────────────────────────────────────────────────────────

const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }

    const admin = await SuperAdminUser.findOne({ where: { email: email.toLowerCase().trim() } });
    if (!admin) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    if (!admin.isActive) {
      return res.status(403).json({ success: false, message: 'Your account is deactivated. Contact super admin.' });
    }

    const isMatch = await bcrypt.compare(password, admin.password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    // Update lastLogin
    admin.lastLogin = new Date();
    await admin.save();

    const token = jwt.sign(
      {
        id: admin.id,
        email: admin.email,
        role: admin.role,
        type: 'SUPER_ADMIN_PORTAL',
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      message: 'Login successful.',
      token,
      admin: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        phone: admin.phone,
        role: admin.role,
        permissions: admin.permissions || [],
        assignedSocieties: admin.assignedSocieties || [],
        lastLogin: admin.lastLogin,
      },
    });
  } catch (error) {
    console.error('Super Admin Login error:', error);
    res.status(500).json({ success: false, message: 'Server error during login.' });
  }
};

const getMe = async (req, res) => {
  try {
    const admin = req.superAdmin;
    res.json({
      success: true,
      admin: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        phone: admin.phone,
        role: admin.role,
        permissions: admin.permissions || [],
        assignedSocieties: admin.assignedSocieties || [],
        lastLogin: admin.lastLogin,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─── Staff & RBAC Management ──────────────────────────────────────────────────

const listStaff = async (req, res) => {
  try {
    const staff = await SuperAdminUser.findAll({
      attributes: ['id', 'name', 'email', 'phone', 'role', 'permissions', 'assignedSocieties', 'isActive', 'lastLogin', 'createdAt'],
      order: [['createdAt', 'DESC']],
    });
    res.json({ success: true, count: staff.length, staff });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const createStaff = async (req, res) => {
  try {
    const { name, email, phone, password, role, permissions, assignedSocieties } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'Name, email, and password are required.' });
    }

    const existing = await SuperAdminUser.findOne({ where: { email: email.toLowerCase().trim() } });
    if (existing) {
      return res.status(400).json({ success: false, message: 'A staff member with this email already exists.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newStaff = await SuperAdminUser.create({
      name,
      email: email.toLowerCase().trim(),
      phone: phone || null,
      password: hashedPassword,
      role: role || 'SUPPORT_STAFF',
      permissions: Array.isArray(permissions) ? permissions : [],
      assignedSocieties: Array.isArray(assignedSocieties) ? assignedSocieties : [],
      isActive: true,
    });

    await recordAuditLog({
      req,
      action: 'CREATE_STAFF_MEMBER',
      targetEntity: 'SuperAdminUser',
      targetId: newStaff.id,
      reason: `Created staff member ${newStaff.email} with role ${newStaff.role}`,
      diff: { created: { email: newStaff.email, role: newStaff.role, permissions: newStaff.permissions } },
    });

    res.status(201).json({
      success: true,
      message: 'Staff member created successfully.',
      staff: {
        id: newStaff.id,
        name: newStaff.name,
        email: newStaff.email,
        phone: newStaff.phone,
        role: newStaff.role,
        permissions: newStaff.permissions,
        assignedSocieties: newStaff.assignedSocieties,
        isActive: newStaff.isActive,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateStaffPermissions = async (req, res) => {
  try {
    const { id } = req.params;
    const { role, permissions, assignedSocieties, isActive, name, phone, password } = req.body;

    const staff = await SuperAdminUser.findByPk(id);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff member not found.' });
    }

    // Prevent demoting the last root super admin
    if (staff.email === 'superadmin@maintainx.com' && role && role !== 'SUPER_ADMIN') {
      return res.status(400).json({ success: false, message: 'Root Super Admin cannot be demoted.' });
    }

    const oldState = {
      role: staff.role,
      permissions: staff.permissions,
      assignedSocieties: staff.assignedSocieties,
      isActive: staff.isActive,
    };

    if (role) staff.role = role;
    if (permissions !== undefined) staff.permissions = Array.isArray(permissions) ? permissions : [];
    if (assignedSocieties !== undefined) staff.assignedSocieties = Array.isArray(assignedSocieties) ? assignedSocieties : [];
    if (isActive !== undefined) staff.isActive = Boolean(isActive);
    if (name) staff.name = name;
    if (phone !== undefined) staff.phone = phone;
    if (password) {
      staff.password = await bcrypt.hash(password, 10);
    }

    await staff.save();

    await recordAuditLog({
      req,
      action: 'UPDATE_STAFF_PERMISSIONS',
      targetEntity: 'SuperAdminUser',
      targetId: staff.id,
      reason: `Updated permissions/role for ${staff.email}`,
      diff: {
        before: oldState,
        after: {
          role: staff.role,
          permissions: staff.permissions,
          assignedSocieties: staff.assignedSocieties,
          isActive: staff.isActive,
        },
      },
    });

    res.json({
      success: true,
      message: 'Staff permissions updated successfully.',
      staff: {
        id: staff.id,
        name: staff.name,
        email: staff.email,
        phone: staff.phone,
        role: staff.role,
        permissions: staff.permissions,
        assignedSocieties: staff.assignedSocieties,
        isActive: staff.isActive,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const deleteStaff = async (req, res) => {
  try {
    const { id } = req.params;
    const staff = await SuperAdminUser.findByPk(id);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff member not found.' });
    }

    if (staff.role === 'SUPER_ADMIN' && staff.id === req.superAdmin.id) {
      return res.status(400).json({ success: false, message: 'You cannot delete your own Super Admin account.' });
    }

    staff.isActive = false;
    await staff.save();

    await recordAuditLog({
      req,
      action: 'DEACTIVATE_STAFF',
      targetEntity: 'SuperAdminUser',
      targetId: staff.id,
      reason: `Deactivated staff member ${staff.email}`,
    });

    res.json({ success: true, message: 'Staff member deactivated successfully.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─── Platform Metrics & Global Overview ───────────────────────────────────────

const getPlatformOverview = async (req, res) => {
  try {
    const totalSocieties = await Society.count();
    const totalFlats = await Flat.count();
    const totalOccupiedFlats = await Flat.count({
      where: {
        [Op.or]: [
          { ownerName: { [Op.ne]: null } },
          { isAppRegistered: true },
        ],
      },
    });
    const totalUsers = await User.count();
    const totalStaff = await SuperAdminUser.count();

    // Financial aggregates across all societies
    const bills = await MaintenanceBill.findAll({
      attributes: ['status', 'totalAmount'],
    });

    let totalBilled = 0;
    let totalCollected = 0;
    let totalPendingBills = 0;
    let totalPaidBills = 0;

    bills.forEach((b) => {
      const amt = parseFloat(b.totalAmount || 0);
      totalBilled += amt;
      if (b.status === 'PAID') {
        totalCollected += amt;
        totalPaidBills++;
      } else {
        totalPendingBills++;
      }
    });

    const totalOutstanding = Math.max(0, totalBilled - totalCollected);

    // Recent societies
    const recentSocieties = await Society.findAll({
      order: [['createdAt', 'DESC']],
      limit: 5,
      include: [{ model: Flat, as: 'flats', attributes: ['id'] }],
    });

    // Recent audit logs
    const recentAuditLogs = await SuperAdminAuditLog.findAll({
      order: [['createdAt', 'DESC']],
      limit: 10,
    });

    res.json({
      success: true,
      metrics: {
        totalSocieties,
        totalFlats,
        totalOccupiedFlats,
        totalUsers,
        totalStaff,
        financials: {
          totalBilled,
          totalCollected,
          totalOutstanding,
          collectionRate: totalBilled > 0 ? ((totalCollected / totalBilled) * 100).toFixed(1) : 0,
          totalPaidBills,
          totalPendingBills,
        },
      },
      recentSocieties: recentSocieties.map((s) => ({
        id: s.id,
        name: s.name,
        city: s.city,
        adminCode: s.adminCode,
        buildingCode: s.buildingCode,
        flatCount: s.flats ? s.flats.length : 0,
        createdAt: s.createdAt,
      })),
      recentAuditLogs,
    });
  } catch (error) {
    console.error('getPlatformOverview error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─── Building Onboarding & Registration ───────────────────────────────────────

/**
 * Onboards a new society and automatically provisions all its flats
 * across wings and floors in one atomic database transaction.
 */
const onboardSociety = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const {
      name,
      address,
      city,
      pincode,
      adminCode,
      buildingCode,
      defaultMaintenanceAmount = 2500,
      // Flat generation parameters
      wings = ['A'],
      wingsConfig = null, // e.g. [{ wing: 'A', floors: 4, flatsPerFloor: 2, defaultMaintenanceAmount: 3000, shopFloors: [0, 1] }]
      floorsPerWing = 5,
      flatsPerFloor = 4,
      numberingFormat = 'FLOOR_BASED', // 'FLOOR_BASED' (101, 102...) or 'SEQUENTIAL' (1, 2...)
      flatType = 'FLAT',
      maxAccounts = 5,
      customFlats = null, // Optional explicit list of flats [{ wing, flatNumber, floor, type, maintenanceAmount, isMaintenanceExempt, maintenanceNotes }]
    } = req.body;

    if (!name || !address || !city || !pincode || !adminCode) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Name, address, city, pincode, and adminCode are required.',
      });
    }

    // Auto-generate buildingCode if not provided (e.g. MX-9481)
    let finalBuildingCode = buildingCode ? buildingCode.trim().toUpperCase() : null;
    if (!finalBuildingCode) {
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      const prefix = name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'MX';
      finalBuildingCode = `${prefix}${randomSuffix}`.slice(0, 6);
    }

    // Check buildingCode uniqueness
    const existingCode = await Society.findOne({ where: { buildingCode: finalBuildingCode }, transaction });
    if (existingCode) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: `Building code ${finalBuildingCode} is already taken. Please choose another or leave empty to auto-generate.`,
      });
    }

    // 1. Create Society
    const society = await Society.create({
      name: name.trim(),
      address: address.trim(),
      city: city.trim(),
      pincode: pincode.trim(),
      adminCode: adminCode.trim(),
      buildingCode: finalBuildingCode,
      defaultMaintenanceAmount: parseFloat(defaultMaintenanceAmount) || 2500,
    }, { transaction });

    // 2. Generate Flats
    const flatRecords = [];

    if (Array.isArray(customFlats) && customFlats.length > 0) {
      // Use user-customized flat list with individual maintenance fee / exemptions
      for (const f of customFlats) {
        flatRecords.push({
          societyId: society.id,
          wing: (f.wing && f.wing.trim()) || 'Main',
          flatNumber: String(f.flatNumber).trim(),
          type: f.type || 'FLAT',
          floor: f.floor !== undefined && f.floor !== null ? parseInt(f.floor, 10) : null,
          floorName: f.floorName || (f.floor ? `Floor ${f.floor}` : null),
          maxAccounts: f.maxAccounts || maxAccounts || 5,
          maintenanceAmount: f.isMaintenanceExempt
            ? 0
            : f.maintenanceAmount !== undefined && f.maintenanceAmount !== null && f.maintenanceAmount !== ''
            ? parseFloat(f.maintenanceAmount)
            : parseFloat(defaultMaintenanceAmount) || 2500,
          isMaintenanceExempt: Boolean(f.isMaintenanceExempt),
          maintenanceNotes: f.maintenanceNotes || null,
          residentType: 'OWNER',
          isAppRegistered: false,
          registrationSource: 'ADMIN_MANUAL',
        });
      }
    } else if (Array.isArray(wingsConfig) && wingsConfig.length > 0) {
      // Per-wing independent architecture (e.g. Wing A 4 floors 2 flats, Wing B 6 floors 3 flats, Wing C 8 floors 5 flats)
      for (const w of wingsConfig) {
        const cleanWing = String(w.wing).trim() || 'Main';
        const wingFloors = Math.max(1, parseInt(w.floors, 10) || 1);
        const wingFlatsPerFloor = Math.max(1, parseInt(w.flatsPerFloor, 10) || 1);
        const wingMaint = w.defaultMaintenanceAmount !== undefined ? parseFloat(w.defaultMaintenanceAmount) : parseFloat(defaultMaintenanceAmount) || 2500;
        const shopFloors = Array.isArray(w.shopFloors) ? w.shopFloors.map(Number) : [];

        for (let floor = 1; floor <= wingFloors; floor++) {
          const isFloorShops = shopFloors.includes(floor) || (floor === 1 && w.groundFloorIsShops);

          for (let f = 1; f <= wingFlatsPerFloor; f++) {
            const unitPad = f < 10 ? `0${f}` : `${f}`;
            const flatNum = isFloorShops ? `G-${unitPad}` : `${floor}${unitPad}`;
            const unitType = isFloorShops ? 'SHOP' : (w.defaultType || 'FLAT');

            flatRecords.push({
              societyId: society.id,
              wing: cleanWing,
              flatNumber: flatNum,
              type: unitType,
              floor: floor,
              maxAccounts: maxAccounts || 5,
              maintenanceAmount: isFloorShops && w.shopMaintenanceAmount ? parseFloat(w.shopMaintenanceAmount) : wingMaint,
              isMaintenanceExempt: false,
              residentType: 'OWNER',
              isAppRegistered: false,
              registrationSource: 'ADMIN_MANUAL',
            });
          }
        }
      }
    } else {
      // Standard multi-wing generation
      const wingsList = Array.isArray(wings) && wings.length > 0 ? wings : ['Main'];
      const floorsCount = Math.max(1, parseInt(floorsPerWing, 10) || 1);
      const flatsCount = Math.max(1, parseInt(flatsPerFloor, 10) || 1);

      for (const wing of wingsList) {
        const cleanWing = String(wing).trim() || 'Main';
        for (let floor = 1; floor <= floorsCount; floor++) {
          for (let f = 1; f <= flatsCount; f++) {
            let flatNum;
            if (numberingFormat === 'FLOOR_BASED') {
              const unitPad = f < 10 ? `0${f}` : `${f}`;
              flatNum = `${floor}${unitPad}`;
            } else {
              flatNum = `${(floor - 1) * flatsCount + f}`;
            }

            flatRecords.push({
              societyId: society.id,
              wing: cleanWing,
              flatNumber: flatNum,
              type: flatType || 'FLAT',
              floor: floor,
              maxAccounts: maxAccounts || 5,
              maintenanceAmount: parseFloat(defaultMaintenanceAmount) || 2500,
              isMaintenanceExempt: false,
              residentType: 'OWNER',
              isAppRegistered: false,
              registrationSource: 'ADMIN_MANUAL',
            });
          }
        }
      }
    }

    // 3. Bulk insert flats
    const createdFlats = await Flat.bulkCreate(flatRecords, {
      transaction,
      validate: true,
    });

    await transaction.commit();

    // 4. Record Audit Log
    await recordAuditLog({
      req,
      action: 'ONBOARD_SOCIETY',
      targetSocietyId: society.id,
      targetEntity: 'Society',
      targetId: society.id,
      reason: `Onboarded society "${society.name}" with ${createdFlats.length} flats across wings [${wings.join(', ')}]`,
      diff: {
        society: { id: society.id, name: society.name, buildingCode: society.buildingCode },
        totalFlatsGenerated: createdFlats.length,
      },
    });

    res.status(201).json({
      success: true,
      message: `Society "${society.name}" onboarded successfully with ${createdFlats.length} flats generated!`,
      society,
      totalFlatsCreated: createdFlats.length,
      flatsSample: createdFlats.slice(0, 10),
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Onboard society error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const listSocieties = async (req, res) => {
  try {
    const { search } = req.query;
    const where = {};

    if (search) {
      where[Op.or] = [
        { name: { [Op.iLike]: `%${search}%` } },
        { city: { [Op.iLike]: `%${search}%` } },
        { buildingCode: { [Op.iLike]: `%${search}%` } },
        { adminCode: { [Op.iLike]: `%${search}%` } },
      ];
    }

    // Check staff assigned societies restriction
    if (req.superAdmin.role !== 'SUPER_ADMIN' && Array.isArray(req.superAdmin.assignedSocieties) && req.superAdmin.assignedSocieties.length > 0) {
      where.id = { [Op.in]: req.superAdmin.assignedSocieties };
    }

    const societies = await Society.findAll({
      where,
      order: [['id', 'ASC']],
      include: [
        { model: Flat, as: 'flats', attributes: ['id', 'wing', 'ownerName', 'isAppRegistered'] },
      ],
    });

    // Compute metrics for each society
    const results = await Promise.all(
      societies.map(async (soc) => {
        const flats = soc.flats || [];
        const totalFlats = flats.length;
        const occupiedFlats = flats.filter((f) => f.ownerName || f.isAppRegistered).length;

        // Distinct wings
        const wingsSet = new Set(flats.map((f) => f.wing || 'Main'));
        const wings = Array.from(wingsSet);

        // Bill totals
        const bills = await MaintenanceBill.findAll({
          where: { societyId: soc.id },
          attributes: ['totalAmount', 'status'],
        });

        let billed = 0;
        let collected = 0;
        bills.forEach((b) => {
          const amt = parseFloat(b.totalAmount || 0);
          billed += amt;
          if (b.status === 'PAID') {
            collected += amt;
          }
        });

        return {
          id: soc.id,
          name: soc.name,
          address: soc.address,
          city: soc.city,
          pincode: soc.pincode,
          adminCode: soc.adminCode,
          buildingCode: soc.buildingCode,
          totalFlats,
          occupiedFlats,
          wings,
          totalBilled: billed,
          totalCollected: collected,
          totalOutstanding: Math.max(0, billed - collected),
          createdAt: soc.createdAt,
        };
      })
    );

    res.json({ success: true, count: results.length, societies: results });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getSocietyDetails = async (req, res) => {
  try {
    const { id } = req.params;
    const society = await Society.findByPk(id, {
      include: [
        {
          model: Flat,
          as: 'flats',
          include: [
            {
              model: UserFlat,
              as: 'flatUsers',
              include: [{ model: User, as: 'user', attributes: ['id', 'name', 'phone', 'email', 'role'] }],
            },
          ],
        },
      ],
    });

    if (!society) {
      return res.status(404).json({ success: false, message: 'Society not found.' });
    }

    // Admins for this society
    const societyAdmins = await User.findAll({
      where: { societyId: id, role: 'ADMIN' },
      attributes: ['id', 'name', 'phone', 'email'],
    });

    // Bills statistics
    const bills = await MaintenanceBill.findAll({
      where: { societyId: id },
      attributes: ['id', 'status', 'totalAmount', 'month', 'year'],
    });

    let totalBilled = 0;
    let totalCollected = 0;
    bills.forEach((b) => {
      const amt = parseFloat(b.totalAmount || 0);
      totalBilled += amt;
      if (b.status === 'PAID') {
        totalCollected += amt;
      }
    });

    res.json({
      success: true,
      society: {
        ...society.toJSON(),
        flats: society.flats,
        admins: societyAdmins,
        metrics: {
          totalFlats: society.flats ? society.flats.length : 0,
          occupiedFlats: society.flats ? society.flats.filter((f) => f.ownerName || f.isAppRegistered).length : 0,
          totalBilled,
          totalCollected,
          totalOutstanding: Math.max(0, totalBilled - totalCollected),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateSociety = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, address, city, pincode, adminCode, buildingCode } = req.body;

    const society = await Society.findByPk(id);
    if (!society) {
      return res.status(404).json({ success: false, message: 'Society not found.' });
    }

    const oldState = { ...society.toJSON() };

    if (name) society.name = name.trim();
    if (address) society.address = address.trim();
    if (city) society.city = city.trim();
    if (pincode) society.pincode = pincode.trim();
    if (adminCode) society.adminCode = adminCode.trim();
    if (buildingCode) society.buildingCode = buildingCode.trim().toUpperCase();

    await society.save();

    await recordAuditLog({
      req,
      action: 'UPDATE_SOCIETY',
      targetSocietyId: society.id,
      targetEntity: 'Society',
      targetId: society.id,
      reason: `Updated details for society ${society.name}`,
      diff: { before: oldState, after: society.toJSON() },
    });

    res.json({ success: true, message: 'Society updated successfully.', society });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─── Omni-Control & Discrepancy Resolution ────────────────────────────────────

/**
 * Lists all flats in a society along with linked resident accounts
 */
const getSocietyFlats = async (req, res) => {
  try {
    const { id } = req.params;
    const { wing, search } = req.query;

    const where = { societyId: parseInt(id, 10) };
    if (wing) where.wing = wing;
    if (search) {
      where[Op.or] = [
        { flatNumber: { [Op.iLike]: `%${search}%` } },
        { ownerName: { [Op.iLike]: `%${search}%` } },
        { ownerPhone: { [Op.iLike]: `%${search}%` } },
      ];
    }

    const flats = await Flat.findAll({
      where,
      order: [
        ['wing', 'ASC'],
        ['floor', 'ASC'],
        ['flatNumber', 'ASC'],
      ],
      include: [
        {
          model: UserFlat,
          as: 'flatUsers',
          include: [
            {
              model: User,
              as: 'user',
              attributes: ['id', 'name', 'phone', 'email', 'role'],
            },
          ],
        },
      ],
    });

    res.json({ success: true, count: flats.length, flats });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Creates an individual flat in a society (discrepancy fix if a flat was missed)
 */
const createFlat = async (req, res) => {
  try {
    const {
      id,
    } = req.params;
    const {
      wing,
      flatNumber,
      type,
      floor,
      floorName,
      maxAccounts,
      residentType,
      ownerName,
      ownerPhone,
      maintenanceAmount,
      isMaintenanceExempt,
      maintenanceNotes,
      areaSqFt,
      committeeRole,
      isBuildingAdmin,
    } = req.body;

    if (!flatNumber) {
      return res.status(400).json({ success: false, message: 'Flat number is required.' });
    }

    const isSuperAdmin = req.superAdmin?.role === 'SUPER_ADMIN';
    if (!isSuperAdmin && ((committeeRole && committeeRole !== 'SOCIETY_MEMBER') || isBuildingAdmin === true)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Only Super Admin can assign committee roles or building admin access.',
      });
    }

    const flat = await Flat.create({
      societyId: parseInt(id, 10),
      wing: (wing && wing.trim()) || 'Main',
      flatNumber: String(flatNumber).trim(),
      type: type || 'FLAT',
      floor: floor ? parseInt(floor, 10) : null,
      floorName: floorName || (floor ? `Floor ${floor}` : null),
      maxAccounts: maxAccounts || 5,
      maintenanceAmount: isMaintenanceExempt ? 0 : (maintenanceAmount ? parseFloat(maintenanceAmount) : null),
      isMaintenanceExempt: Boolean(isMaintenanceExempt),
      maintenanceNotes: maintenanceNotes || null,
      areaSqFt: areaSqFt ? parseInt(areaSqFt, 10) : null,
      residentType: residentType || 'OWNER',
      ownerName: ownerName || null,
      ownerPhone: ownerPhone || null,
      committeeRole: isSuperAdmin && committeeRole ? committeeRole : 'SOCIETY_MEMBER',
      isBuildingAdmin: isSuperAdmin ? Boolean(isBuildingAdmin) : false,
      isAppRegistered: Boolean(ownerName),
      registrationSource: 'ADMIN_MANUAL',
    });

    if (flat.isBuildingAdmin) {
      await syncFlatAdminUsers(flat);
    }

    await recordAuditLog({
      req,
      action: 'CREATE_FLAT',
      targetSocietyId: id,
      targetEntity: 'Flat',
      targetId: flat.id,
      reason: `Added flat ${flat.wing}-${flat.flatNumber}`,
    });

    res.status(201).json({ success: true, message: 'Flat created successfully.', flat });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Updates an individual flat (e.g. increase maxAccounts, change wing/number, update owner, committee role, building admin)
 */
const updateFlat = async (req, res) => {
  try {
    const { flatId } = req.params;
    const {
      wing,
      flatNumber,
      type,
      floor,
      floorName,
      maxAccounts,
      residentType,
      ownerName,
      ownerPhone,
      isActive,
      maintenanceAmount,
      isMaintenanceExempt,
      maintenanceNotes,
      areaSqFt,
      committeeRole,
      isBuildingAdmin,
    } = req.body;

    const flat = await Flat.findByPk(flatId);
    if (!flat) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const isSuperAdmin = req.superAdmin?.role === 'SUPER_ADMIN';
    const isChangingRole = committeeRole !== undefined && committeeRole !== flat.committeeRole;
    const isChangingAdmin = isBuildingAdmin !== undefined && Boolean(isBuildingAdmin) !== Boolean(flat.isBuildingAdmin);
    const isChangingStructure =
      (wing !== undefined && String(wing).trim() !== String(flat.wing || 'Main').trim()) ||
      (flatNumber !== undefined && String(flatNumber).trim() !== String(flat.flatNumber).trim()) ||
      (type !== undefined && type !== flat.type) ||
      (floor !== undefined && Number(floor) !== Number(flat.floor)) ||
      (floorName !== undefined && String(floorName || '') !== String(flat.floorName || '')) ||
      (isActive !== undefined && Boolean(isActive) !== Boolean(flat.isActive));

    if (!isSuperAdmin && (isChangingRole || isChangingAdmin || isChangingStructure)) {
      return res.status(403).json({
        success: false,
        message:
          'Access denied: Only Super Admin can update building flat structure, wing/unit identity, committee roles, or building admin access.',
      });
    }

    const oldState = { ...flat.toJSON() };

    if (wing !== undefined) flat.wing = wing.trim();
    if (flatNumber !== undefined) flat.flatNumber = String(flatNumber).trim();
    if (type !== undefined) flat.type = type;
    if (floor !== undefined) flat.floor = floor;
    if (floorName !== undefined) flat.floorName = floorName;
    if (maxAccounts !== undefined) flat.maxAccounts = parseInt(maxAccounts, 10);
    if (residentType !== undefined) flat.residentType = residentType;
    if (ownerName !== undefined) flat.ownerName = ownerName ? ownerName.trim() : null;
    if (ownerPhone !== undefined) {
      flat.ownerPhone = ownerPhone ? String(ownerPhone).trim() : null;
      if (flat.ownerPhone) {
        flat.registrationSource = 'ADMIN_MANUAL';
      }
    }
    if (isActive !== undefined) flat.isActive = Boolean(isActive);
    if (maintenanceAmount !== undefined) flat.maintenanceAmount = maintenanceAmount !== null && maintenanceAmount !== '' ? parseFloat(maintenanceAmount) : null;
    if (isMaintenanceExempt !== undefined) {
      flat.isMaintenanceExempt = Boolean(isMaintenanceExempt);
      if (flat.isMaintenanceExempt) flat.maintenanceAmount = 0;
    }
    if (maintenanceNotes !== undefined) flat.maintenanceNotes = maintenanceNotes;
    if (areaSqFt !== undefined) flat.areaSqFt = areaSqFt ? parseInt(areaSqFt, 10) : null;
    if (committeeRole !== undefined) flat.committeeRole = committeeRole;
    if (isBuildingAdmin !== undefined) flat.isBuildingAdmin = Boolean(isBuildingAdmin);

    await flat.save();

    // Side-effects on linked users:
    // 1. Sync ownerPhone primary ownership & pending request targets
    if (ownerPhone !== undefined || ownerName !== undefined) {
      await syncFlatOwnerPhoneSideEffects({
        flat,
        ownerName: flat.ownerName,
        ownerPhone: flat.ownerPhone,
      });
    }

    // 2. If isBuildingAdmin was updated, elevate or demote linked users
    if (isBuildingAdmin !== undefined) {
      await syncFlatAdminUsers(flat);
    }

    await recordAuditLog({
      req,
      action: 'UPDATE_FLAT',
      targetSocietyId: flat.societyId,
      targetEntity: 'Flat',
      targetId: flat.id,
      reason: req.body?.reason || `Updated flat ${flat.wing}-${flat.flatNumber} settings`,
      diff: { before: oldState, after: flat.toJSON() },
    });

    res.json({ success: true, message: 'Flat updated successfully.', flat });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Shared helper: Safely removes one or more flats and their dependent records inside a transaction.
 */
const destroyFlatsWithRelations = async (flatIds, transaction) => {
  if (!flatIds.length) return;

  // 1. Delete Payments tied to Bills of these flats, then delete Bills
  const bills = await MaintenanceBill.findAll({
    where: { flatId: { [Op.in]: flatIds } },
    attributes: ['id'],
    transaction,
  });
  const billIds = bills.map((b) => b.id);
  if (billIds.length > 0) {
    await Payment.destroy({ where: { billId: { [Op.in]: billIds } }, transaction });
    await MaintenanceBill.destroy({ where: { id: { [Op.in]: billIds } }, transaction });
  }

  // 2. Delete UserFlat links for these flats
  await UserFlat.destroy({ where: { flatId: { [Op.in]: flatIds } }, transaction });

  // 3. Reassign or clear User.flatId for users pointing to deleted flats
  const affectedUsers = await User.findAll({
    where: { flatId: { [Op.in]: flatIds } },
    attributes: ['id'],
    transaction,
  });
  for (const u of affectedUsers) {
    const fallbackMapping = await UserFlat.findOne({
      where: { userId: u.id, status: 'APPROVED' },
      attributes: ['flatId', 'societyId'],
      transaction,
    });
    await User.update(
      {
        flatId: fallbackMapping ? fallbackMapping.flatId : null,
        ...(fallbackMapping ? { societyId: fallbackMapping.societyId } : {}),
      },
      { where: { id: u.id }, validate: false, transaction }
    );
  }

  // 4. Destroy the flats themselves
  await Flat.destroy({ where: { id: { [Op.in]: flatIds } }, transaction });
};

/**
 * Deletes a single flat (Super Admin ONLY).
 */
const deleteFlat = async (req, res) => {
  try {
    const { flatId } = req.params;
    const flat = await Flat.findByPk(flatId);
    if (!flat) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const beforeState = { ...flat.toJSON() };
    await sequelize.transaction(async (t) => {
      await destroyFlatsWithRelations([flat.id], t);
    });

    await recordAuditLog({
      req,
      action: 'DELETE_FLAT',
      targetSocietyId: beforeState.societyId,
      targetEntity: 'Flat',
      targetId: beforeState.id,
      reason: req.body?.reason || `Deleted flat ${beforeState.wing}-${beforeState.flatNumber}`,
      diff: { deleted: beforeState },
    });

    res.json({
      success: true,
      message: `Flat ${beforeState.wing}-${beforeState.flatNumber} deleted successfully.`,
    });
  } catch (error) {
    console.error('deleteFlat error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Deletes an entire Wing and all flats inside it (Super Admin ONLY).
 */
const deleteWing = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const wingName = decodeURIComponent(req.params.wingName || '').trim();
    if (!wingName) {
      return res.status(400).json({ success: false, message: 'Wing name is required.' });
    }

    const flatsInWing = await Flat.findAll({
      where: { societyId, wing: wingName },
      attributes: ['id', 'flatNumber', 'wing'],
    });
    if (flatsInWing.length === 0) {
      return res.status(404).json({ success: false, message: `No units found in Wing "${wingName}".` });
    }

    const flatIds = flatsInWing.map((f) => f.id);
    await sequelize.transaction(async (t) => {
      await destroyFlatsWithRelations(flatIds, t);
    });

    await recordAuditLog({
      req,
      action: 'DELETE_WING',
      targetSocietyId: societyId,
      targetEntity: 'Wing',
      targetId: wingName,
      reason: req.body?.reason || `Deleted Wing "${wingName}" (${flatIds.length} units removed)`,
      diff: { wing: wingName, unitsRemoved: flatIds.length },
    });

    res.json({
      success: true,
      message: `Wing "${wingName}" and its ${flatIds.length} unit(s) deleted successfully.`,
      deletedCount: flatIds.length,
    });
  } catch (error) {
    console.error('deleteWing error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Updates building flat structure: Add Wing (bulk units), Add Floor, or Rename Wing (Super Admin ONLY).
 */
const updateBuildingStructure = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const { action } = req.body;

    const society = await Society.findByPk(societyId);
    if (!society) {
      return res.status(404).json({ success: false, message: 'Society not found.' });
    }

    if (action === 'RENAME_WING') {
      const oldWing = String(req.body.oldWing || '').trim();
      const newWing = String(req.body.newWing || '').trim();
      if (!oldWing || !newWing) {
        return res.status(400).json({ success: false, message: 'oldWing and newWing are required.' });
      }
      if (oldWing === newWing) {
        return res.status(400).json({ success: false, message: 'New wing name must be different.' });
      }

      const conflict = await Flat.findOne({ where: { societyId, wing: newWing } });
      if (conflict) {
        return res.status(409).json({
          success: false,
          message: `Wing "${newWing}" already exists in this building. Choose a unique wing name.`,
        });
      }

      const [updatedCount] = await Flat.update(
        { wing: newWing },
        { where: { societyId, wing: oldWing } }
      );
      if (updatedCount === 0) {
        return res.status(404).json({ success: false, message: `Wing "${oldWing}" not found.` });
      }

      await recordAuditLog({
        req,
        action: 'RENAME_WING',
        targetSocietyId: societyId,
        targetEntity: 'Wing',
        targetId: newWing,
        reason: `Renamed Wing "${oldWing}" to "${newWing}" (${updatedCount} units updated)`,
      });

      return res.json({
        success: true,
        message: `Wing "${oldWing}" renamed to "${newWing}" (${updatedCount} units).`,
      });
    }

    if (action === 'ADD_WING' || action === 'ADD_FLOOR') {
      const wingName = String(req.body.wing || req.body.wingName || '').trim() || 'Main';
      const floorsCount = action === 'ADD_FLOOR' ? 1 : Math.max(1, parseInt(req.body.floorsCount || 1, 10));
      const startFloor = action === 'ADD_FLOOR' ? parseInt(req.body.floor || 1, 10) : 1;
      const flatsPerFloor = Math.max(1, parseInt(req.body.flatsPerFloor || 4, 10));
      const flatType = req.body.flatType || 'FLAT';
      const numberingFormat = req.body.numberingFormat || 'FLOOR_BASED';
      const floorNameOverride = req.body.floorName ? String(req.body.floorName).trim() : null;
      const defaultMaintenanceAmount =
        req.body.maintenanceAmount !== undefined && req.body.maintenanceAmount !== ''
          ? parseFloat(req.body.maintenanceAmount)
          : society.defaultMaintenanceAmount || null;

      const existingInWing = await Flat.findAll({
        where: { societyId, wing: wingName },
        attributes: ['flatNumber'],
      });
      const existingNumbers = new Set(existingInWing.map((f) => String(f.flatNumber).trim()));

      const toCreate = [];
      let seq = existingInWing.length + 1;

      for (let idx = 0; idx < floorsCount; idx++) {
        const floorNum = startFloor + idx;
        for (let u = 1; u <= flatsPerFloor; u++) {
          const flatNum =
            numberingFormat === 'SEQUENTIAL'
              ? String(seq++)
              : `${floorNum}${String(u).padStart(2, '0')}`;
          if (existingNumbers.has(flatNum)) continue;
          existingNumbers.add(flatNum);
          toCreate.push({
            societyId,
            wing: wingName,
            flatNumber: flatNum,
            floor: floorNum,
            floorName: floorNameOverride || `Floor ${floorNum}`,
            type: flatType,
            maxAccounts: 5,
            maintenanceAmount: defaultMaintenanceAmount,
            isActive: true,
          });
        }
      }

      if (toCreate.length === 0) {
        return res.status(409).json({
          success: false,
          message: `All generated unit numbers already exist in Wing "${wingName}".`,
        });
      }

      await Flat.bulkCreate(toCreate);

      await recordAuditLog({
        req,
        action: action === 'ADD_WING' ? 'ADD_WING' : 'ADD_FLOOR',
        targetSocietyId: societyId,
        targetEntity: 'Society',
        targetId: String(societyId),
        reason: `Added ${toCreate.length} unit(s) to Wing "${wingName}"`,
      });

      return res.status(201).json({
        success: true,
        message: `Added ${toCreate.length} unit(s) to Wing "${wingName}".`,
        createdCount: toCreate.length,
      });
    }

    return res.status(400).json({
      success: false,
      message: 'Unsupported structure action. Use ADD_WING, ADD_FLOOR, or RENAME_WING.',
    });
  } catch (error) {
    console.error('updateBuildingStructure error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Toggles Building Admin role on a specific flat directly from Super Admin
 */
const toggleFlatBuildingAdmin = async (req, res) => {
  try {
    const { flatId } = req.params;
    const flat = await Flat.findByPk(flatId);
    if (!flat) return res.status(404).json({ success: false, message: 'Flat not found.' });

    flat.isBuildingAdmin =
      req.body?.isBuildingAdmin !== undefined
        ? Boolean(req.body.isBuildingAdmin)
        : !flat.isBuildingAdmin;
    await flat.save();

    await syncFlatAdminUsers(flat);

    await recordAuditLog({
      req,
      action: flat.isBuildingAdmin ? 'PROMOTE_BUILDING_ADMIN' : 'REVOKE_BUILDING_ADMIN',
      targetSocietyId: flat.societyId,
      targetEntity: 'Flat',
      targetId: flat.id,
      reason: req.body?.reason || `Super Admin toggled Building Admin for Flat ${flat.wing}-${flat.flatNumber} to ${flat.isBuildingAdmin}`,
    });

    res.json({
      success: true,
      message: `Flat ${flat.wing}-${flat.flatNumber} ${flat.isBuildingAdmin ? 'promoted to' : 'removed from'} Building Admin.`,
      isBuildingAdmin: flat.isBuildingAdmin,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Sets Society Committee Role / Designation on a flat
 */
const setFlatCommitteeRole = async (req, res) => {
  try {
    const { flatId } = req.params;
    const { committeeRole, isBuildingAdmin, replaceExisting = false, reason } = req.body;
    if (!VALID_COMMITTEE_ROLES.includes(committeeRole)) {
      return res.status(400).json({
        success: false,
        message: `Invalid committee role. Must be one of: ${VALID_COMMITTEE_ROLES.join(', ')}`,
      });
    }

    const flat = await Flat.findByPk(flatId);
    if (!flat) return res.status(404).json({ success: false, message: 'Flat not found.' });

    if (replaceExisting && KEY_OFFICE_BEARERS.includes(committeeRole)) {
      await Flat.update(
        { committeeRole: 'COMMITTEE_MEMBER' },
        { where: { societyId: flat.societyId, committeeRole, id: { [Op.ne]: flat.id } } }
      );
    }

    const oldRole = flat.committeeRole;
    flat.committeeRole = committeeRole;
    if (isBuildingAdmin !== undefined) {
      flat.isBuildingAdmin = Boolean(isBuildingAdmin);
    }
    await flat.save();

    if (isBuildingAdmin !== undefined) {
      await syncFlatAdminUsers(flat);
    }

    await recordAuditLog({
      req,
      action: 'UPDATE_COMMITTEE_ROLE',
      targetSocietyId: flat.societyId,
      targetEntity: 'Flat',
      targetId: flat.id,
      reason: reason || `Updated committee designation from ${oldRole} to ${committeeRole} for Flat ${flat.wing}-${flat.flatNumber}`,
    });

    res.json({
      success: true,
      message: `Designation updated to ${committeeRole}.`,
      committeeRole: flat.committeeRole,
      isBuildingAdmin: flat.isBuildingAdmin,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Unlinks a resident user from a flat directly from Super Admin portal.
 * This directly resolves residency discrepancies without needing building admin intervention!
 */
const unlinkResidentFromFlat = async (req, res) => {
  try {
    const { flatId, userId } = req.params;
    const { reason } = req.body;

    const flat = await Flat.findByPk(flatId);
    if (!flat) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    const userFlat = await UserFlat.findOne({
      where: { flatId, userId },
      include: [{ model: User, as: 'user' }],
    });

    if (!userFlat) {
      return res.status(404).json({ success: false, message: 'Resident link not found on this flat.' });
    }

    const residentEmailOrPhone = userFlat.user ? userFlat.user.phone : userId;

    // Delete mapping
    await userFlat.destroy();

    // Check remaining users on this flat
    const remainingCount = await UserFlat.count({ where: { flatId } });
    if (remainingCount === 0) {
      flat.isAppRegistered = false;
      await flat.save();
    }

    await recordAuditLog({
      req,
      action: 'UNLINK_RESIDENT',
      targetSocietyId: flat.societyId,
      targetEntity: 'UserFlat',
      targetId: `${flatId}_${userId}`,
      reason: reason || 'Discrepancy fix: Resident unlinked by Super Admin',
      diff: {
        flat: `${flat.wing}-${flat.flatNumber}`,
        unlinkedUser: residentEmailOrPhone,
      },
    });

    res.json({
      success: true,
      message: `Resident (${residentEmailOrPhone}) unlinked successfully from flat ${flat.wing}-${flat.flatNumber}.`,
    });
  } catch (error) {
    console.error('Unlink resident error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Links a user account to a flat directly from Super Admin portal.
 */
const linkResidentToFlat = async (req, res) => {
  try {
    const { flatId } = req.params;
    const { phone, name, residentType = 'OWNER', occupancyStatus = 'OCCUPIED' } = req.body;

    if (!phone) {
      return res.status(400).json({ success: false, message: 'Resident phone number is required.' });
    }

    const flat = await Flat.findByPk(flatId);
    if (!flat) {
      return res.status(404).json({ success: false, message: 'Flat not found.' });
    }

    // Find or create User
    let user = await User.findOne({ where: { phone: phone.trim() } });
    if (!user) {
      const bcryptHash = await bcrypt.hash('password123', 10);
      user = await User.create({
        phone: phone.trim(),
        email: `user.${phone.trim()}@maintainx.com`,
        password: bcryptHash,
        name: (name && name.trim()) || `Resident ${flat.flatNumber}`,
        role: 'OWNER',
        societyId: flat.societyId,
        flatId: flat.id,
      });
    }

    // Check existing UserFlat
    const existing = await UserFlat.findOne({ where: { userId: user.id, flatId: flat.id } });
    if (existing) {
      return res.status(400).json({ success: false, message: 'User is already linked to this flat.' });
    }

    // Check capacity
    const currentUsersCount = await UserFlat.count({ where: { flatId: flat.id } });
    if (currentUsersCount >= flat.maxAccounts) {
      return res.status(400).json({
        success: false,
        message: `Flat account capacity reached (${flat.maxAccounts} max accounts). Please increase flat max accounts first.`,
      });
    }

    await UserFlat.create({
      userId: user.id,
      flatId: flat.id,
      societyId: flat.societyId,
      residentType,
      occupancyStatus,
    });

    flat.isAppRegistered = true;
    if (!flat.ownerName && residentType === 'OWNER') {
      flat.ownerName = user.name;
      flat.ownerPhone = user.phone;
    }
    await flat.save();

    await recordAuditLog({
      req,
      action: 'LINK_RESIDENT',
      targetSocietyId: flat.societyId,
      targetEntity: 'UserFlat',
      targetId: `${flat.id}_${user.id}`,
      reason: req.body.reason || `Linked ${user.phone} to ${flat.wing}-${flat.flatNumber}`,
      diff: { user: user.phone, flat: `${flat.wing}-${flat.flatNumber}` },
    });

    res.status(201).json({
      success: true,
      message: `User ${user.phone} linked to flat ${flat.wing}-${flat.flatNumber} successfully.`,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Gets maintenance bills for a building with filters
 */
const getSocietyBills = async (req, res) => {
  try {
    const { id } = req.params;
    const { month, year, status, search } = req.query;

    const where = { societyId: parseInt(id, 10) };
    if (month) where.month = month;
    if (year) where.year = parseInt(year, 10);
    if (status) where.status = status;

    const flatInclude = {
      model: Flat,
      as: 'flat',
      attributes: ['id', 'wing', 'flatNumber', 'ownerName', 'ownerPhone'],
    };

    if (search) {
      flatInclude.where = {
        [Op.or]: [
          { flatNumber: { [Op.iLike]: `%${search}%` } },
          { ownerName: { [Op.iLike]: `%${search}%` } },
        ],
      };
    }

    const bills = await MaintenanceBill.findAll({
      where,
      order: [
        ['year', 'DESC'],
        ['month', 'DESC'],
        ['createdAt', 'DESC'],
      ],
      include: [
        flatInclude,
        { model: Payment, as: 'payment' },
      ],
    });

    res.json({ success: true, count: bills.length, bills });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Overrides a maintenance bill (amount or status) - STRICT RBAC: OVERRIDE_MAINTENANCE required!
 * Super Admin or authorized staff can resolve discrepancies directly.
 */
const overrideMaintenanceBill = async (req, res) => {
  try {
    const { billId } = req.params;
    const {
      amount,
      status,
      fineAmount,
      fineReason,
      deductionAmount,
      deductionReason,
      lateFee,
      reason,
    } = req.body;

    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: 'A mandatory audit reason is required to override financial/maintenance data.',
      });
    }

    const bill = await MaintenanceBill.findByPk(billId, {
      include: [{ model: Flat, as: 'flat' }],
    });

    if (!bill) {
      return res.status(404).json({ success: false, message: 'Maintenance bill not found.' });
    }

    const beforeState = {
      totalAmount: bill.totalAmount,
      baseAmount: bill.baseAmount,
      fineAmount: bill.fineAmount,
      deductionAmount: bill.deductionAmount,
      lateFee: bill.lateFee,
      status: bill.status,
    };

    const nextBase = amount !== undefined && amount !== '' ? parseFloat(amount) : parseFloat(bill.baseAmount || 0);
    const nextFine = fineAmount !== undefined && fineAmount !== '' ? parseFloat(fineAmount) : parseFloat(bill.fineAmount || 0);
    const nextDeduction = deductionAmount !== undefined && deductionAmount !== '' ? parseFloat(deductionAmount) : parseFloat(bill.deductionAmount || 0);
    const nextLateFee = lateFee !== undefined && lateFee !== '' ? parseFloat(lateFee) : parseFloat(bill.lateFee || 0);

    const hasNumericAdjustment =
      amount !== undefined ||
      fineAmount !== undefined ||
      deductionAmount !== undefined ||
      lateFee !== undefined;

    if (hasNumericAdjustment) {
      bill.baseAmount = nextBase;
      bill.fineAmount = nextFine;
      bill.deductionAmount = nextDeduction;
      bill.lateFee = nextLateFee;
      if (fineReason !== undefined) bill.fineReason = fineReason;
      if (deductionReason !== undefined) bill.deductionReason = deductionReason;
      bill.totalAmount = Math.max(0, parseFloat((nextBase + nextLateFee + nextFine - nextDeduction).toFixed(2)));
      const baseBreakdown = amount !== undefined ? generateStatutoryBreakdown(nextBase) : bill.breakdown;
      bill.breakdown = ensureBreakdownWithFine(baseBreakdown, nextBase, nextFine, bill.fineReason);
    }

    if (status !== undefined) {
      bill.status = status;
    }

    // Append to status history
    const history = Array.isArray(bill.statusHistory) ? [...bill.statusHistory] : [];
    history.push({
      action: 'SUPER_ADMIN_OVERRIDE',
      by: req.superAdmin.email,
      role: req.superAdmin.role,
      reason: reason.trim(),
      timestamp: new Date().toISOString(),
      before: beforeState,
      after: {
        totalAmount: bill.totalAmount,
        fineAmount: bill.fineAmount,
        deductionAmount: bill.deductionAmount,
        status: bill.status,
      },
    });
    bill.statusHistory = history;

    await bill.save();

    await recordAuditLog({
      req,
      action: 'OVERRIDE_MAINTENANCE_BILL',
      targetSocietyId: bill.societyId,
      targetEntity: 'MaintenanceBill',
      targetId: bill.id,
      reason: reason.trim(),
      diff: {
        flat: bill.flat ? `${bill.flat.wing}-${bill.flat.flatNumber}` : null,
        month: `${bill.month} ${bill.year}`,
        before: beforeState,
        after: {
          totalAmount: bill.totalAmount,
          fineAmount: bill.fineAmount,
          deductionAmount: bill.deductionAmount,
          status: bill.status,
        },
      },
    });

    res.json({
      success: true,
      message: 'Maintenance bill overridden and audit logged successfully.',
      bill,
    });
  } catch (error) {
    console.error('overrideMaintenanceBill error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Generates monthly maintenance bills for a society (same logic as Building Admin)
 */
const generateSocietyBills = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const { month, year, dueDayOfMonth = 25, lateFeeAmount = 0, overrideAmount, breakdown } = req.body;

    const data = await generateBillsForSociety({
      societyId,
      month,
      year,
      dueDayOfMonth,
      lateFeeAmount,
      overrideAmount,
      customBreakdown: breakdown,
    });

    await recordAuditLog({
      req,
      action: 'GENERATE_BILLS',
      targetSocietyId: societyId,
      targetEntity: 'MaintenanceBill',
      reason: `Generated bills for ${data.month}/${data.year}: ${data.created} created, ${data.skipped} skipped`,
      diff: { month: data.month, year: data.year, created: data.created, skipped: data.skipped },
    });

    res.status(201).json({
      success: true,
      message: `Bills generated: ${data.created} created, ${data.skipped} already existed.`,
      data,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Pending Resident Join Requests (Approvals parity with Building Admin)
 */
const getSocietyPendingRequests = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const pending = await UserFlat.findAll({
      where: { societyId, status: 'PENDING' },
      include: [
        { model: User, as: 'user', attributes: ['id', 'name', 'email', 'phone'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing', 'ownerName', 'ownerPhone', 'maxAccounts'] },
      ],
      order: [['createdAt', 'DESC']],
    });

    res.json({ success: true, count: pending.length, requests: pending });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const approveJoinRequest = async (req, res) => {
  try {
    const { userFlatId } = req.params;
    const mapping = await UserFlat.findByPk(userFlatId, {
      include: [
        { model: User, as: 'user', attributes: ['id', 'name', 'phone', 'flatId', 'societyId'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing'] },
      ],
    });
    if (!mapping) return res.status(404).json({ success: false, message: 'Join request not found.' });

    const existingPrimary = await UserFlat.findOne({
      where: { flatId: mapping.flatId, status: 'APPROVED', isPrimaryOwner: true },
    });
    const shouldPromotePrimary = !existingPrimary && !normalizePhone(mapping.flat?.ownerPhone);

    mapping.status = 'APPROVED';
    mapping.approvalDate = new Date();
    if (shouldPromotePrimary) {
      mapping.role = 'OWNER';
      mapping.isPrimaryOwner = true;
    }
    await mapping.save();

    if (mapping.user && !mapping.user.flatId) {
      await User.update(
        { flatId: mapping.flatId, societyId: mapping.societyId },
        { where: { id: mapping.userId } }
      );
    }
    if (shouldPromotePrimary && mapping.flat) {
      await Flat.update(
        {
          isAppRegistered: true,
          ownerPhone: mapping.flat.ownerPhone || normalizePhone(mapping.user?.phone),
          ownerName: mapping.flat.ownerName || mapping.user?.name || null,
        },
        { where: { id: mapping.flatId } }
      );
      if (typeof UserFlat.update === 'function') {
        await UserFlat.update(
          { approvalTarget: 'FLAT_OWNER' },
          { where: { flatId: mapping.flatId, status: 'PENDING' } }
        );
      }
    } else {
      await Flat.update({ isAppRegistered: true }, { where: { id: mapping.flatId } });
    }

    await recordAuditLog({
      req,
      action: 'APPROVE_JOIN_REQUEST',
      targetSocietyId: mapping.societyId,
      targetEntity: 'UserFlat',
      targetId: mapping.id,
      reason: req.body?.reason || `Approved resident ${mapping.user?.name || mapping.userId} for Flat ${mapping.flat?.wing}-${mapping.flat?.flatNumber}`,
    });

    res.json({ success: true, message: 'Resident join request approved.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const rejectJoinRequest = async (req, res) => {
  try {
    const { userFlatId } = req.params;
    const mapping = await UserFlat.findByPk(userFlatId, {
      include: [
        { model: User, as: 'user', attributes: ['id', 'name', 'phone'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing'] },
      ],
    });
    if (!mapping) return res.status(404).json({ success: false, message: 'Join request not found.' });

    mapping.status = 'REJECTED';
    await mapping.save();

    await recordAuditLog({
      req,
      action: 'REJECT_JOIN_REQUEST',
      targetSocietyId: mapping.societyId,
      targetEntity: 'UserFlat',
      targetId: mapping.id,
      reason: req.body?.reason || `Rejected resident ${mapping.user?.name || mapping.userId} for Flat ${mapping.flat?.wing}-${mapping.flat?.flatNumber}`,
    });

    res.json({ success: true, message: 'Resident join request rejected.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Gets expenses ledger for a building
 */
const getSocietyExpenses = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const { month, year } = req.query;

    const where = { societyId };
    if (month) where.month = parseInt(month, 10);
    if (year) where.year = parseInt(year, 10);

    const expenses = await Expense.findAll({
      where,
      order: [['year', 'DESC'], ['month', 'DESC'], ['createdAt', 'DESC']],
      include: [{ model: User, as: 'createdBy', attributes: ['name', 'phone'] }],
    });

    res.json({ success: true, count: expenses.length, expenses });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const createSocietyExpense = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const { category, amount, description, month, year, isRecurring = false } = req.body;
    const validCategories = ['ELECTRICITY', 'WATER', 'CLEANING', 'AMC', 'REPAIRS', 'SECURITY', 'LIFT', 'OTHER'];

    if (!category || amount === undefined || !month || !year) {
      return res.status(400).json({ success: false, message: 'category, amount, month, and year are required.' });
    }
    const cat = String(category).toUpperCase();
    if (!validCategories.includes(cat)) {
      return res.status(400).json({ success: false, message: `Invalid category. Must be one of: ${validCategories.join(', ')}` });
    }

    const createdById = await resolveSocietyActorUserId(societyId);
    const expense = await Expense.create({
      societyId,
      createdById,
      category: cat,
      amount: parseFloat(amount),
      description: description || null,
      month: parseInt(month, 10),
      year: parseInt(year, 10),
      isRecurring: Boolean(isRecurring),
    });

    await recordAuditLog({
      req,
      action: 'CREATE_EXPENSE',
      targetSocietyId: societyId,
      targetEntity: 'Expense',
      targetId: expense.id,
      reason: `Added ${cat} expense of ₹${expense.amount} (${expense.month}/${expense.year})`,
    });

    res.status(201).json({ success: true, message: 'Expense added.', expense });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateSocietyExpense = async (req, res) => {
  try {
    const { expenseId } = req.params;
    const expense = await Expense.findByPk(expenseId);
    if (!expense) return res.status(404).json({ success: false, message: 'Expense not found.' });

    const { category, amount, description, month, year, isRecurring } = req.body;
    const validCategories = ['ELECTRICITY', 'WATER', 'CLEANING', 'AMC', 'REPAIRS', 'SECURITY', 'LIFT', 'OTHER'];
    if (category && !validCategories.includes(String(category).toUpperCase())) {
      return res.status(400).json({ success: false, message: `Invalid category. Must be one of: ${validCategories.join(', ')}` });
    }

    await expense.update({
      ...(category && { category: String(category).toUpperCase() }),
      ...(amount !== undefined && { amount: parseFloat(amount) }),
      ...(description !== undefined && { description }),
      ...(month !== undefined && { month: parseInt(month, 10) }),
      ...(year !== undefined && { year: parseInt(year, 10) }),
      ...(isRecurring !== undefined && { isRecurring: Boolean(isRecurring) }),
    });

    await recordAuditLog({
      req,
      action: 'UPDATE_EXPENSE',
      targetSocietyId: expense.societyId,
      targetEntity: 'Expense',
      targetId: expense.id,
      reason: req.body?.reason || `Updated ${expense.category} expense (₹${expense.amount})`,
    });

    res.json({ success: true, message: 'Expense updated.', expense });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const deleteSocietyExpense = async (req, res) => {
  try {
    const { expenseId } = req.params;
    const expense = await Expense.findByPk(expenseId);
    if (!expense) return res.status(404).json({ success: false, message: 'Expense not found.' });

    const { societyId, category, amount } = expense;
    await expense.destroy();

    await recordAuditLog({
      req,
      action: 'DELETE_EXPENSE',
      targetSocietyId: societyId,
      targetEntity: 'Expense',
      targetId: expenseId,
      reason: `Deleted ${category} expense (₹${amount})`,
    });

    res.json({ success: true, message: 'Expense deleted.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Other Society Revenue (Incomes) management
 */
const getSocietyIncomes = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const { month, year } = req.query;
    const where = { societyId };
    if (month) where.month = parseInt(month, 10);
    if (year) where.year = parseInt(year, 10);

    const incomes = await Income.findAll({
      where,
      order: [['year', 'DESC'], ['month', 'DESC'], ['createdAt', 'DESC']],
      include: [{ model: User, as: 'createdBy', attributes: ['name', 'phone'] }],
    });
    const totalIncome = incomes.reduce((sum, item) => sum + parseFloat(item.amount), 0);

    res.json({ success: true, count: incomes.length, totalIncome: parseFloat(totalIncome.toFixed(2)), incomes });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const createSocietyIncome = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const { title, amount, category = 'OTHER', payerName, month, year, paymentMethod = 'NET_BANKING', notes, isRecurring = false } = req.body;
    if (!title || amount === undefined || !month || !year) {
      return res.status(400).json({ success: false, message: 'title, amount, month, and year are required.' });
    }

    const createdById = await resolveSocietyActorUserId(societyId);
    const receiptNo = `REC-INC-${Date.now().toString().slice(-6)}`;
    const income = await Income.create({
      societyId,
      createdById,
      title: String(title).trim(),
      amount: parseFloat(amount),
      category: String(category).toUpperCase(),
      payerName: payerName ? String(payerName).trim() : null,
      month: parseInt(month, 10),
      year: parseInt(year, 10),
      paymentMethod: String(paymentMethod).toUpperCase(),
      receiptNo,
      notes: notes ? String(notes).trim() : null,
      isRecurring: Boolean(isRecurring),
    });

    await recordAuditLog({
      req,
      action: 'CREATE_INCOME',
      targetSocietyId: societyId,
      targetEntity: 'Income',
      targetId: income.id,
      reason: `Recorded society income "${income.title}" (₹${income.amount})`,
    });

    res.status(201).json({ success: true, message: 'Society income recorded.', income });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const deleteSocietyIncome = async (req, res) => {
  try {
    const { incomeId } = req.params;
    const income = await Income.findByPk(incomeId);
    if (!income) return res.status(404).json({ success: false, message: 'Income record not found.' });

    const { societyId, title, amount } = income;
    await income.destroy();

    await recordAuditLog({
      req,
      action: 'DELETE_INCOME',
      targetSocietyId: societyId,
      targetEntity: 'Income',
      targetId: incomeId,
      reason: `Deleted society income "${title}" (₹${amount})`,
    });

    res.json({ success: true, message: 'Income record deleted.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Notice Board management
 */
const getSocietyNotices = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const notices = await Notice.findAll({
      where: { societyId },
      order: [['createdAt', 'DESC']],
      include: [{ model: User, as: 'postedBy', attributes: ['name', 'role'] }],
    });
    res.json({ success: true, count: notices.length, notices });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const createSocietyNotice = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const { title, body, type = 'NOTICE' } = req.body;
    const validTypes = ['NOTICE', 'ANNOUNCEMENT', 'ALERT', 'EVENT'];
    if (!title || !body) {
      return res.status(400).json({ success: false, message: 'title and body are required.' });
    }
    const t = String(type).toUpperCase();
    if (!validTypes.includes(t)) {
      return res.status(400).json({ success: false, message: `type must be one of: ${validTypes.join(', ')}` });
    }

    const postedById = await resolveSocietyActorUserId(societyId);
    const notice = await Notice.create({
      societyId,
      postedById,
      title: String(title).trim(),
      body: String(body).trim(),
      type: t,
    });

    await recordAuditLog({
      req,
      action: 'CREATE_NOTICE',
      targetSocietyId: societyId,
      targetEntity: 'Notice',
      targetId: notice.id,
      reason: `Posted ${t} notice: "${notice.title}"`,
    });

    res.status(201).json({ success: true, message: 'Notice posted.', notice });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const deleteSocietyNotice = async (req, res) => {
  try {
    const { noticeId } = req.params;
    const notice = await Notice.findByPk(noticeId);
    if (!notice) return res.status(404).json({ success: false, message: 'Notice not found.' });

    const { societyId, title } = notice;
    await notice.destroy();

    await recordAuditLog({
      req,
      action: 'DELETE_NOTICE',
      targetSocietyId: societyId,
      targetEntity: 'Notice',
      targetId: noticeId,
      reason: `Deleted notice: "${title}"`,
    });

    res.json({ success: true, message: 'Notice deleted.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Guideline Rules management
 */
const getSocietyRules = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const rules = await Rule.findAll({
      where: { societyId },
      order: [['order', 'ASC'], ['createdAt', 'ASC']],
      include: [{ model: User, as: 'updatedBy', attributes: ['name'] }],
    });
    res.json({ success: true, count: rules.length, rules });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const createSocietyRule = async (req, res) => {
  try {
    const societyId = parseInt(req.params.id, 10);
    const { title, description, order = 0 } = req.body;
    if (!title || !description) {
      return res.status(400).json({ success: false, message: 'title and description are required.' });
    }

    const updatedById = await resolveSocietyActorUserId(societyId);
    const rule = await Rule.create({
      societyId,
      updatedById,
      title: String(title).trim(),
      description: String(description).trim(),
      order: parseInt(order, 10) || 0,
    });

    await recordAuditLog({
      req,
      action: 'CREATE_RULE',
      targetSocietyId: societyId,
      targetEntity: 'Rule',
      targetId: rule.id,
      reason: `Published building rule: "${rule.title}"`,
    });

    res.status(201).json({ success: true, message: 'Rule added.', rule });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const deleteSocietyRule = async (req, res) => {
  try {
    const { ruleId } = req.params;
    const rule = await Rule.findByPk(ruleId);
    if (!rule) return res.status(404).json({ success: false, message: 'Rule not found.' });

    const { societyId, title } = rule;
    await rule.destroy();

    await recordAuditLog({
      req,
      action: 'DELETE_RULE',
      targetSocietyId: societyId,
      targetEntity: 'Rule',
      targetId: ruleId,
      reason: `Deleted building rule: "${title}"`,
    });

    res.json({ success: true, message: 'Rule deleted.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─── Audit Logs ───────────────────────────────────────────────────────────────

const getAuditLogs = async (req, res) => {
  try {
    const { societyId, action, limit = 50, offset = 0 } = req.query;
    const where = {};

    if (societyId) where.targetSocietyId = societyId;
    if (action) where.action = action;

    const { count, rows } = await SuperAdminAuditLog.findAndCountAll({
      where,
      order: [['createdAt', 'DESC']],
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
      include: [
        { model: SuperAdminUser, as: 'admin', attributes: ['name', 'email', 'role'] },
        { model: Society, as: 'society', attributes: ['name', 'buildingCode'] },
      ],
    });

    res.json({ success: true, total: count, auditLogs: rows });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  seedInitialSuperAdmin,
  login,
  getMe,
  listStaff,
  createStaff,
  updateStaffPermissions,
  deleteStaff,
  getPlatformOverview,
  onboardSociety,
  listSocieties,
  getSocietyDetails,
  updateSociety,
  getSocietyFlats,
  createFlat,
  updateFlat,
  deleteFlat,
  deleteWing,
  updateBuildingStructure,
  toggleFlatBuildingAdmin,
  setFlatCommitteeRole,
  unlinkResidentFromFlat,
  linkResidentToFlat,
  getSocietyBills,
  generateSocietyBills,
  overrideMaintenanceBill,
  getSocietyPendingRequests,
  approveJoinRequest,
  rejectJoinRequest,
  getSocietyExpenses,
  createSocietyExpense,
  updateSocietyExpense,
  deleteSocietyExpense,
  getSocietyIncomes,
  createSocietyIncome,
  deleteSocietyIncome,
  getSocietyNotices,
  createSocietyNotice,
  deleteSocietyNotice,
  getSocietyRules,
  createSocietyRule,
  deleteSocietyRule,
  getAuditLogs,
};
