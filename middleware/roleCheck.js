const { User } = require('../models');

/**
 * Middleware: requireAdmin
 * Use after verifyToken. Verifies current DB ADMIN role (falling back to JWT for mock unit tests).
 */
const requireAdmin = async (req, res, next) => {
  if (!req.user) {
    return res.status(403).json({
      success: false,
      message: 'Access denied. This action requires Admin privileges.',
    });
  }

  try {
    if (req.user.userId) {
      const dbUser = await User.findByPk(req.user.userId, {
        attributes: ['id', 'role', 'isActive'],
      });
      if (!dbUser || !dbUser.isActive || dbUser.role !== 'ADMIN') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. This action requires Admin privileges.',
        });
      }
      req.user.role = dbUser.role;
      return next();
    }

    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. This action requires Admin privileges.',
      });
    }
    return next();
  } catch (err) {
    console.error('requireAdmin error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { requireAdmin };
