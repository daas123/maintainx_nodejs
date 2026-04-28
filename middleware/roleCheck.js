/**
 * Middleware: requireAdmin
 * Use after verifyToken. Allows only ADMIN role users.
 */
const requireAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'ADMIN') {
    return res.status(403).json({
      success: false,
      message: 'Access denied. This action requires Admin privileges.',
    });
  }
  next();
};

module.exports = { requireAdmin };
