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
  SuperAdminUser,
  SuperAdminAuditLog,
} = require('../models');
const { JWT_SECRET, recordAuditLog } = require('../middleware/superAdminAuth');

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
    } = req.body;

    if (!flatNumber) {
      return res.status(400).json({ success: false, message: 'Flat number is required.' });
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
      isAppRegistered: Boolean(ownerName),
      registrationSource: 'ADMIN_MANUAL',
    });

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
    // 1. If ownerPhone was provided/updated and an existing User matches this phone, auto-approve them!
    if (flat.ownerPhone) {
      const existingUser = await User.findOne({
        where: { phone: flat.ownerPhone, societyId: flat.societyId },
      });
      if (existingUser) {
        const [uf, created] = await UserFlat.findOrCreate({
          where: { userId: existingUser.id, flatId: flat.id },
          defaults: {
            societyId: flat.societyId,
            role: 'OWNER',
            status: 'APPROVED',
            approvalDate: new Date(),
            notes: 'Auto-approved by Super Admin flat owner registration',
          },
        });
        if (!created && uf.status === 'PENDING') {
          uf.status = 'APPROVED';
          uf.approvalDate = new Date();
          await uf.save();
        }
        if (flat.isBuildingAdmin && existingUser.role !== 'ADMIN' && existingUser.role !== 'SUPER_ADMIN') {
          existingUser.role = 'ADMIN';
          await existingUser.save();
        }
      }
    }

    // 2. If isBuildingAdmin was updated, elevate or demote linked users
    if (isBuildingAdmin !== undefined) {
      const userFlats = await UserFlat.findAll({ where: { flatId: flat.id } });
      const userIds = userFlats.map((u) => u.userId);

      if (flat.isBuildingAdmin) {
        if (userIds.length > 0) {
          await User.update({ role: 'ADMIN' }, { where: { id: userIds, societyId: flat.societyId }, validate: false });
        }
        if (flat.ownerPhone) {
          await User.update({ role: 'ADMIN' }, { where: { phone: flat.ownerPhone, societyId: flat.societyId }, validate: false });
        }
      } else {
        if (userIds.length > 0) {
          await User.update({ role: 'OWNER' }, { where: { id: userIds, societyId: flat.societyId, role: 'ADMIN' }, validate: false });
        }
        if (flat.ownerPhone) {
          await User.update({ role: 'OWNER' }, { where: { phone: flat.ownerPhone, societyId: flat.societyId, role: 'ADMIN' }, validate: false });
        }
      }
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
 * Toggles Building Admin role on a specific flat directly from Super Admin
 */
const toggleFlatBuildingAdmin = async (req, res) => {
  try {
    const { flatId } = req.params;
    const flat = await Flat.findByPk(flatId);
    if (!flat) return res.status(404).json({ success: false, message: 'Flat not found.' });

    flat.isBuildingAdmin = !flat.isBuildingAdmin;
    await flat.save();

    const userFlats = await UserFlat.findAll({ where: { flatId: flat.id } });
    const userIds = userFlats.map((u) => u.userId);

    if (flat.isBuildingAdmin) {
      if (userIds.length > 0) {
        await User.update({ role: 'ADMIN' }, { where: { id: userIds, societyId: flat.societyId }, validate: false });
      }
      if (flat.ownerPhone) {
        await User.update({ role: 'ADMIN' }, { where: { phone: flat.ownerPhone, societyId: flat.societyId }, validate: false });
      }
    } else {
      if (userIds.length > 0) {
        await User.update({ role: 'OWNER' }, { where: { id: userIds, societyId: flat.societyId, role: 'ADMIN' }, validate: false });
      }
      if (flat.ownerPhone) {
        await User.update({ role: 'OWNER' }, { where: { phone: flat.ownerPhone, societyId: flat.societyId, role: 'ADMIN' }, validate: false });
      }
    }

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
    const { committeeRole, reason } = req.body;
    const validRoles = ['SOCIETY_MEMBER', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'COMMITTEE_MEMBER'];
    if (!validRoles.includes(committeeRole)) {
      return res.status(400).json({
        success: false,
        message: `Invalid committee role. Must be one of: ${validRoles.join(', ')}`,
      });
    }

    const flat = await Flat.findByPk(flatId);
    if (!flat) return res.status(404).json({ success: false, message: 'Flat not found.' });

    const oldRole = flat.committeeRole;
    flat.committeeRole = committeeRole;
    await flat.save();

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
      user = await User.create({
        phone: phone.trim(),
        name: (name && name.trim()) || `Resident ${flat.flatNumber}`,
        role: 'resident',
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
    const { amount, status, paidAmount, reason } = req.body;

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
      status: bill.status,
    };

    if (amount !== undefined) {
      bill.totalAmount = parseFloat(amount);
      bill.baseAmount = parseFloat(amount);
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
      after: { totalAmount: bill.totalAmount, status: bill.status },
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
        after: { totalAmount: bill.totalAmount, status: bill.status },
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
 * Gets expenses ledger for a building
 */
const getSocietyExpenses = async (req, res) => {
  try {
    const { id } = req.params;
    const { month, year } = req.query;

    const where = { societyId: id };
    if (month) where.month = month;
    if (year) where.year = parseInt(year, 10);

    const expenses = await Expense.findAll({
      where,
      order: [['date', 'DESC']],
      include: [{ model: User, as: 'createdBy', attributes: ['name', 'phone'] }],
    });

    res.json({ success: true, count: expenses.length, expenses });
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
  toggleFlatBuildingAdmin,
  setFlatCommitteeRole,
  unlinkResidentFromFlat,
  linkResidentToFlat,
  getSocietyBills,
  overrideMaintenanceBill,
  getSocietyExpenses,
  getAuditLogs,
};
