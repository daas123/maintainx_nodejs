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
    const { name, email, password, phone, societyId, role = 'OWNER', flatNumber, adminCode } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'name, email, and password are required.' });
    }

    const existing = await User.findOne({ where: { email } });
    if (existing) return res.status(409).json({ success: false, message: 'Email is already registered.' });

    let flatId = null;
    let resolvedSocietyId = null;
    const normalizedRole = role.toUpperCase();

    if (societyId) {
      resolvedSocietyId = societyId;
      const society = await Society.findByPk(societyId);
      if (!society) return res.status(404).json({ success: false, message: 'Society not found.' });

      if (normalizedRole === 'ADMIN') {
        if (!adminCode || adminCode !== society.adminCode) {
          return res.status(403).json({ success: false, message: 'Invalid admin code.' });
        }
      } else {
        if (!flatNumber) {
          return res.status(400).json({ success: false, message: 'flatNumber is required for owners.' });
        }
        const flat = await Flat.findOne({ where: { societyId, flatNumber: String(flatNumber) } });
        if (!flat) return res.status(404).json({ success: false, message: `Flat ${flatNumber} not found in this society.` });
        if (!flat.isActive) return res.status(400).json({ success: false, message: 'This flat is not active.' });

        const flatOwner = await User.findOne({ where: { flatId: flat.id } });
        if (flatOwner) return res.status(409).json({ success: false, message: 'This flat already has a registered owner.' });
        flatId = flat.id;
      }
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const user = await User.create({
      name, email, password: hashedPassword,
      phone: phone || null, role: normalizedRole, societyId: resolvedSocietyId, flatId,
    });

    if (flatId) {
      await UserFlat.create({
        userId: user.id,
        flatId: flatId,
        societyId: resolvedSocietyId,
        role: normalizedRole === 'ADMIN' ? 'OWNER' : normalizedRole,
        status: 'APPROVED',
      });
    }

    const safeUser = user.toJSON();
    delete safeUser.password;
    const token = generateToken(safeUser);

    res.status(201).json({ success: true, message: 'Registration successful.', data: { user: safeUser, token } });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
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
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor'] },
      ],
    });

    if (!user || !user.isActive) {
      return res.status(401).json({ success: false, message: 'Invalid email/phone or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(401).json({ success: false, message: 'Invalid email/phone or password.' });

    const safeUser = user.toJSON();
    delete safeUser.password;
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
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor', 'wing'] },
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
          attributes: ['id', 'flatNumber', 'wing', 'floor', 'type', 'isActive'],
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
          where: { flatId: m.flatId, status: 'PENDING' },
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
          const overdueBills = pendingBills.filter(b => new Date(b.dueDate) < today);
          const currentBillList = pendingBills.filter(b => new Date(b.dueDate) >= today);
          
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
            const isOverdue = new Date(b.dueDate) < today;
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
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor'] },
      ]
    });

    if (!mapping) {
      return res.status(403).json({ success: false, message: 'You do not have access to this flat.' });
    }

    // Update active context on User
    await User.update(
      { flatId: mapping.flatId, societyId: mapping.societyId },
      { where: { id: userId } }
    );

    // Fetch updated user details
    const updatedUser = await User.findByPk(userId, {
      attributes: { exclude: ['password'] },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city', 'address'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor'] },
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

    // 4. Create UserFlat relationship as PENDING
    await UserFlat.create({
      userId,
      flatId: flat.id,
      societyId: society.id,
      role: 'OWNER',
      status: 'PENDING'
    });

    // 5. Update owner name on User model if provided
    if (ownerName) {
      await User.update({ name: ownerName }, { where: { id: userId } });
    }

    res.status(201).json({
      success: true,
      message: `Join request for Flat ${flatNumber} (Wing ${flat.wing}) in ${society.name} submitted successfully. Approval is pending from the committee head.`,
      data: {
        flatId: flat.id,
        flatNo: flat.flatNumber,
        wing: flat.wing,
        buildingName: society.name,
        buildingCode: society.buildingCode,
        city: society.city,
        approvalStatus: 'PENDING'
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
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'wing'] }
      ]
    });

    res.json({ success: true, data: pending });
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

// ─── POST /api/auth/otp-login [NEW] ──────────────────────────────────────────
const otpLogin = async (req, res) => {
  try {
    const phone = req.body.phone || req.body.mobile;
    const { otp } = req.body;

    if (!phone || !otp) {
      return res.status(400).json({ success: false, message: 'phone and otp are required.' });
    }

    if (otp !== '0000') {
      return res.status(401).json({ success: false, message: 'Invalid OTP code.' });
    }

    // Find user by phone
    let user = await User.findOne({
      where: { phone },
      include: [
        { model: Society, as: 'society', attributes: ['id', 'name', 'city'] },
        { model: Flat, as: 'flat', attributes: ['id', 'flatNumber', 'floor'] },
      ]
    });

    let message = 'Login successful.';

    if (!user) {
      // Auto-register new user
      const bcrypt = require('bcryptjs');
      const hashedPassword = await bcrypt.hash('password123', 12);
      const suffix = phone.slice(-4);
      
      user = await User.create({
        name: `Resident ${suffix}`,
        email: `user.${phone}@maintainx.com`,
        password: hashedPassword,
        phone: phone,
        role: 'OWNER',
        societyId: null,
        flatId: null
      });

      message = 'Registration and login successful.';
    }

    const safeUser = user.toJSON();
    delete safeUser.password;
    const token = generateToken(safeUser);

    res.json({ success: true, message, data: { user: safeUser, token } });
  } catch (err) {
    console.error('otpLogin error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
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
