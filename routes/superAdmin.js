const express = require('express');
const router = express.Router();
const superAdminController = require('../controllers/superAdminController');
const {
  authenticateSuperAdmin,
  requireSuperAdminRole,
  requirePermission,
} = require('../middleware/superAdminAuth');

// ─── Public Super Admin Auth ──────────────────────────────────────────────────
router.post('/login', superAdminController.login);

// ─── Authenticated Session ────────────────────────────────────────────────────
router.use(authenticateSuperAdmin);

router.get('/me', superAdminController.getMe);
router.get('/overview', superAdminController.getPlatformOverview);

// ─── Building Onboarding & Societies ──────────────────────────────────────────
router.get(
  '/societies',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.listSocieties
);

router.post(
  '/societies/onboard',
  requireSuperAdminRole,
  superAdminController.onboardSociety
);

router.get(
  '/societies/:id',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.getSocietyDetails
);

router.put(
  '/societies/:id',
  requireSuperAdminRole,
  superAdminController.updateSociety
);

router.post(
  '/societies/:id/structure',
  requireSuperAdminRole,
  superAdminController.updateBuildingStructure
);

router.delete(
  '/societies/:id/wings/:wingName',
  requireSuperAdminRole,
  superAdminController.deleteWing
);

// ─── Flats & Omni-Control Resident Discrepancies ──────────────────────────────
router.get(
  '/societies/:id/flats',
  requirePermission('MANAGE_FLATS'),
  superAdminController.getSocietyFlats
);

router.post(
  '/societies/:id/flats',
  requireSuperAdminRole,
  superAdminController.createFlat
);

router.put(
  '/flats/:flatId',
  requirePermission('MANAGE_FLATS'),
  superAdminController.updateFlat
);

router.delete(
  '/flats/:flatId',
  requireSuperAdminRole,
  superAdminController.deleteFlat
);

router.post(
  '/flats/:flatId/toggle-admin',
  requireSuperAdminRole,
  superAdminController.toggleFlatBuildingAdmin
);

router.put(
  '/flats/:flatId/committee-role',
  requireSuperAdminRole,
  superAdminController.setFlatCommitteeRole
);

router.delete(
  '/flats/:flatId/residents/:userId',
  requirePermission('MANAGE_RESIDENTS'),
  superAdminController.unlinkResidentFromFlat
);

router.post(
  '/flats/:flatId/residents',
  requirePermission('MANAGE_RESIDENTS'),
  superAdminController.linkResidentToFlat
);

// ─── Resident Join Request Approvals ──────────────────────────────────────────
router.get(
  '/societies/:id/pending-requests',
  requirePermission('MANAGE_RESIDENTS'),
  superAdminController.getSocietyPendingRequests
);

router.post(
  '/requests/:userFlatId/approve',
  requirePermission('MANAGE_RESIDENTS'),
  superAdminController.approveJoinRequest
);

router.post(
  '/requests/:userFlatId/reject',
  requirePermission('MANAGE_RESIDENTS'),
  superAdminController.rejectJoinRequest
);

// ─── Financials & Maintenance Overrides ───────────────────────────────────────
router.get(
  '/societies/:id/bills',
  requirePermission('VIEW_FINANCIALS'),
  superAdminController.getSocietyBills
);

router.post(
  '/societies/:id/bills/generate',
  requirePermission('OVERRIDE_MAINTENANCE'),
  superAdminController.generateSocietyBills
);

// STRICT PERMISSION: OVERRIDE_MAINTENANCE is required to edit bills or resolve bill discrepancies!
router.put(
  '/bills/:billId/override',
  requirePermission('OVERRIDE_MAINTENANCE'),
  superAdminController.overrideMaintenanceBill
);

router.get(
  '/societies/:id/expenses',
  requirePermission('VIEW_FINANCIALS'),
  superAdminController.getSocietyExpenses
);

router.post(
  '/societies/:id/expenses',
  requirePermission('MANAGE_EXPENSES'),
  superAdminController.createSocietyExpense
);

router.put(
  '/expenses/:expenseId',
  requirePermission('MANAGE_EXPENSES'),
  superAdminController.updateSocietyExpense
);

router.delete(
  '/expenses/:expenseId',
  requirePermission('MANAGE_EXPENSES'),
  superAdminController.deleteSocietyExpense
);

router.get(
  '/societies/:id/incomes',
  requirePermission('VIEW_FINANCIALS'),
  superAdminController.getSocietyIncomes
);

router.post(
  '/societies/:id/incomes',
  requirePermission('MANAGE_EXPENSES'),
  superAdminController.createSocietyIncome
);

router.delete(
  '/incomes/:incomeId',
  requirePermission('MANAGE_EXPENSES'),
  superAdminController.deleteSocietyIncome
);

// ─── Society Notices & Guideline Rules ────────────────────────────────────────
router.get(
  '/societies/:id/notices',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.getSocietyNotices
);

router.post(
  '/societies/:id/notices',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.createSocietyNotice
);

router.delete(
  '/notices/:noticeId',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.deleteSocietyNotice
);

router.get(
  '/societies/:id/rules',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.getSocietyRules
);

router.post(
  '/societies/:id/rules',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.createSocietyRule
);

router.delete(
  '/rules/:ruleId',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.deleteSocietyRule
);

// ─── Staff & Granular RBAC Management ─────────────────────────────────────────
router.get(
  '/staff',
  requirePermission('MANAGE_STAFF'),
  superAdminController.listStaff
);

router.post(
  '/staff',
  requirePermission('MANAGE_STAFF'),
  superAdminController.createStaff
);

router.put(
  '/staff/:id',
  requirePermission('MANAGE_STAFF'),
  superAdminController.updateStaffPermissions
);

router.delete(
  '/staff/:id',
  requirePermission('MANAGE_STAFF'),
  superAdminController.deleteStaff
);

// ─── Audit Trail ──────────────────────────────────────────────────────────────
router.get(
  '/audit-logs',
  requirePermission('VIEW_AUDIT_LOGS'),
  superAdminController.getAuditLogs
);

module.exports = router;
