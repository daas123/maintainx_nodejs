/**
 * models/index.js
 * Central hub: imports all models, sets up associations, exports everything.
 * Import from here in controllers: const { User, Society, ... } = require('../models');
 */

const sequelize = require('../config/db');

const Society         = require('./Society');
const Flat            = require('./Flat');
const User            = require('./User');
const UserFlat        = require('./UserFlat');
const Expense         = require('./Expense');
const Income          = require('./Income');
const MaintenanceBill = require('./MaintenanceBill');
const Payment         = require('./Payment');
const Notice          = require('./Notice');
const Rule            = require('./Rule');
const Faq             = require('./Faq');
const Poll            = require('./Poll');
const Vote            = require('./Vote');
const SuperAdminUser  = require('./SuperAdminUser');
const SuperAdminAuditLog = require('./SuperAdminAuditLog');

// ─── Associations ─────────────────────────────────────────────────────────────

// Society ↔ Flat  (one building → many flats)
Society.hasMany(Flat, { foreignKey: 'societyId', as: 'flats', onDelete: 'CASCADE' });
Flat.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// Society ↔ User  (one building → many users)
Society.hasMany(User, { foreignKey: 'societyId', as: 'users', onDelete: 'CASCADE' });
User.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// Flat ↔ User  (one flat → one owner)
Flat.hasOne(User, { foreignKey: 'flatId', as: 'owner' });
User.belongsTo(Flat, { foreignKey: 'flatId', as: 'flat' });

// User ↔ UserFlat (One User can have many UserFlats)
User.hasMany(UserFlat, { foreignKey: 'userId', as: 'userFlats', onDelete: 'CASCADE' });
UserFlat.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// Flat ↔ UserFlat (One Flat can be mapped in many UserFlats)
Flat.hasMany(UserFlat, { foreignKey: 'flatId', as: 'flatUsers', onDelete: 'CASCADE' });
UserFlat.belongsTo(Flat, { foreignKey: 'flatId', as: 'flat' });

// Society ↔ UserFlat (One Society can have many UserFlats)
Society.hasMany(UserFlat, { foreignKey: 'societyId', as: 'societyUsers', onDelete: 'CASCADE' });
UserFlat.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// Society ↔ Expense
Society.hasMany(Expense, { foreignKey: 'societyId', as: 'expenses', onDelete: 'CASCADE' });
Expense.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// User ↔ Expense  (who created this expense entry)
User.hasMany(Expense, { foreignKey: 'createdById', as: 'createdExpenses' });
Expense.belongsTo(User, { foreignKey: 'createdById', as: 'createdBy' });

// Society ↔ Income (Other revenue: shop rent, hall, terrace)
Society.hasMany(Income, { foreignKey: 'societyId', as: 'incomes', onDelete: 'CASCADE' });
Income.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// User ↔ Income (who recorded this income)
User.hasMany(Income, { foreignKey: 'createdById', as: 'createdIncomes' });
Income.belongsTo(User, { foreignKey: 'createdById', as: 'createdBy' });

// Society ↔ MaintenanceBill
Society.hasMany(MaintenanceBill, { foreignKey: 'societyId', as: 'bills', onDelete: 'CASCADE' });
MaintenanceBill.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// Flat ↔ MaintenanceBill  (one flat → many monthly bills)
Flat.hasMany(MaintenanceBill, { foreignKey: 'flatId', as: 'bills', onDelete: 'CASCADE' });
MaintenanceBill.belongsTo(Flat, { foreignKey: 'flatId', as: 'flat' });

// MaintenanceBill ↔ Payment  (one bill → one payment)
MaintenanceBill.hasOne(Payment, { foreignKey: 'billId', as: 'payment' });
Payment.belongsTo(MaintenanceBill, { foreignKey: 'billId', as: 'bill' });

// User ↔ Payment
User.hasMany(Payment, { foreignKey: 'userId', as: 'payments' });
Payment.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// Society ↔ Notice
Society.hasMany(Notice, { foreignKey: 'societyId', as: 'notices', onDelete: 'CASCADE' });
Notice.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// User ↔ Notice  (who posted this notice)
User.hasMany(Notice, { foreignKey: 'postedById', as: 'postedNotices' });
Notice.belongsTo(User, { foreignKey: 'postedById', as: 'postedBy' });

// Society ↔ Rule
Society.hasMany(Rule, { foreignKey: 'societyId', as: 'rules', onDelete: 'CASCADE' });
Rule.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// User ↔ Rule  (who last updated this rule)
User.hasMany(Rule, { foreignKey: 'updatedById', as: 'updatedRules' });
Rule.belongsTo(User, { foreignKey: 'updatedById', as: 'updatedBy' });

// Society ↔ Poll
Society.hasMany(Poll, { foreignKey: 'societyId', as: 'polls', onDelete: 'CASCADE' });
Poll.belongsTo(Society, { foreignKey: 'societyId', as: 'society' });

// Poll ↔ Vote
Poll.hasMany(Vote, { foreignKey: 'pollId', as: 'votes', onDelete: 'CASCADE' });
Vote.belongsTo(Poll, { foreignKey: 'pollId', as: 'poll' });

// User ↔ Vote
User.hasMany(Vote, { foreignKey: 'userId', as: 'votes', onDelete: 'CASCADE' });
Vote.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// SuperAdminUser ↔ SuperAdminAuditLog
SuperAdminUser.hasMany(SuperAdminAuditLog, { foreignKey: 'adminId', as: 'auditLogs' });
SuperAdminAuditLog.belongsTo(SuperAdminUser, { foreignKey: 'adminId', as: 'admin' });

// Society ↔ SuperAdminAuditLog
Society.hasMany(SuperAdminAuditLog, { foreignKey: 'targetSocietyId', as: 'superAdminAuditLogs' });
SuperAdminAuditLog.belongsTo(Society, { foreignKey: 'targetSocietyId', as: 'society' });

// ─── Exports ──────────────────────────────────────────────────────────────────
module.exports = {
  sequelize,
  Society,
  Flat,
  User,
  UserFlat,
  Expense,
  Income,
  MaintenanceBill,
  Payment,
  Notice,
  Rule,
  Faq,
  Poll,
  Vote,
  SuperAdminUser,
  SuperAdminAuditLog,
};
