const jwt = require('jsonwebtoken');
const { SuperAdminUser, SuperAdminAuditLog } = require('../models');

const JWT_SECRET = process.env.JWT_SECRET || 'maintainx-superadmin-secret-key-2026';

/**
 * Authenticates JWT token for Super Admin portal users.
 */
const authenticateSuperAdmin = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Please provide a valid Bearer token.',
      });
    }

    const token = authHeader.split(' ')[1];
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired session token. Please log in again.',
      });
    }

    if (!decoded.id || decoded.type !== 'SUPER_ADMIN_PORTAL') {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized token scope.',
      });
    }

    const admin = await SuperAdminUser.findByPk(decoded.id);
    if (!admin) {
      return res.status(401).json({
        success: false,
        message: 'Super admin user not found.',
      });
    }

    if (!admin.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated. Please contact an administrator.',
      });
    }

    req.superAdmin = admin;
    next();
  } catch (error) {
    console.error('Super Admin Auth Middleware Error:', error);
    res.status(500).json({ success: false, message: 'Authentication error.' });
  }
};

/**
 * Requires the authenticated user to have the root 'SUPER_ADMIN' role.
 */
const requireSuperAdminRole = (req, res, next) => {
  if (!req.superAdmin || req.superAdmin.role !== 'SUPER_ADMIN') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Root Super Admin role required for this operation.',
    });
  }
  next();
};

/**
 * Checks for a specific granular permission.
 * Super Admin role automatically bypasses and grants all permissions.
 */
const requirePermission = (permissionKey) => {
  return (req, res, next) => {
    if (!req.superAdmin) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    // Root super admin has all permissions
    if (req.superAdmin.role === 'SUPER_ADMIN') {
      return next();
    }

    const permissions = Array.isArray(req.superAdmin.permissions)
      ? req.superAdmin.permissions
      : [];

    if (permissions.includes(permissionKey)) {
      return next();
    }

    return res.status(403).json({
      success: false,
      message: `Access denied: You do not have the '${permissionKey}' permission. Super Admin must grant you access to perform this action.`,
      requiredPermission: permissionKey,
    });
  };
};

/**
 * Helper to record an audit log entry for Super Admin actions.
 */
const recordAuditLog = async ({
  req,
  action,
  targetSocietyId = null,
  targetEntity = null,
  targetId = null,
  reason = null,
  diff = null,
}) => {
  try {
    const adminId = req.superAdmin ? req.superAdmin.id : null;
    const adminEmail = req.superAdmin ? req.superAdmin.email : null;
    const ipAddress = req.ip || req.headers['x-forwarded-for'] || null;

    await SuperAdminAuditLog.create({
      adminId,
      adminEmail,
      action,
      targetSocietyId,
      targetEntity,
      targetId: targetId ? String(targetId) : null,
      reason,
      diff,
      ipAddress,
    });
  } catch (err) {
    console.error('Failed to write Super Admin audit log:', err.message);
  }
};

module.exports = {
  JWT_SECRET,
  authenticateSuperAdmin,
  requireSuperAdminRole,
  requirePermission,
  recordAuditLog,
};
