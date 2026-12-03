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
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.onboardSociety
);

router.get(
  '/societies/:id',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.getSocietyDetails
);

router.put(
  '/societies/:id',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.updateSociety
);

// ─── Flats & Omni-Control Resident Discrepancies ──────────────────────────────
router.get(
  '/societies/:id/flats',
  requirePermission('MANAGE_FLATS'),
  superAdminController.getSocietyFlats
);

router.post(
  '/societies/:id/flats',
  requirePermission('MANAGE_FLATS'),
  superAdminController.createFlat
);

router.put(
  '/flats/:flatId',
  requirePermission('MANAGE_FLATS'),
  superAdminController.updateFlat
);

router.post(
  '/flats/:flatId/toggle-admin',
  requirePermission('MANAGE_BUILDINGS'),
  superAdminController.toggleFlatBuildingAdmin
);

router.put(
  '/flats/:flatId/committee-role',
  requirePermission('MANAGE_FLATS'),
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

// ─── Financials & Maintenance Overrides ───────────────────────────────────────
router.get(
  '/societies/:id/bills',
  requirePermission('VIEW_FINANCIALS'),
  superAdminController.getSocietyBills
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
