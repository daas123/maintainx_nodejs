# MaintainX Backend (`maintainx_nodejs`) — Repo Memory

> **Auto-Update & Cross-Machine Sync Rule:** Before starting work on any machine (Cloud Shell or Home), run `git pull origin main` and read `## 7. Cross-Machine Handoff` + `## 6. Changelog`. Whenever routes, controllers, models, middleware, auth/billing rules, tests, or any code changes are pushed to `main`, update `## 6. Changelog` and `## 7. Cross-Machine Handoff` in this `GEMINI.md` in the same push so both Cloud Shell and your local machine at home stay 100% in sync. Never commit `.env`.

## 1. Tech Stack & Entry Point
- **Runtime / Framework:** Node.js (CommonJS), Express `^5.2.1`, Sequelize `^6.37.7`, PostgreSQL (`pg`, Neon DB in production).
- **Entry Point:** `index.js` (connects DB, runs `sequelize.sync({ alter: true })`, relaxes optional `NOT NULL` constraints, mounts `/api/*` routes, runs `PORT` from `.env` or `3000`).
- **Deployment:** Render (`https://maintainx-nodejs.onrender.com/api`).

## 2. Models (`models/`)
`index.js` registers & associates:
- `Society`, `Flat`, `User`, `UserFlat`, `Expense`, `Income`, `MaintenanceBill`, `Payment`, `Notice`, `Rule`, `Faq`, `Poll`, `Vote`, `SuperAdminUser`, `SuperAdminAuditLog`.
- Key fields:
  - `User.societyId` and `User.flatId` are nullable (`allowNull: true`) so OTP-authenticated residents can onboard to a building/flat afterwards via `/auth/add-flat`.
  - `Flat.committeeRole` (`SOCIETY_MEMBER`, `CHAIRMAN`, `SECRETARY`, `TREASURER`, `COMMITTEE_MEMBER`) and `Flat.isBuildingAdmin` (boolean) control building-level admin elevation.
  - `MaintenanceBill` has unique index on `(flat_id, month, year)`.

## 3. API Namespaces (`routes/`)
- `/api/auth`: `register`, `login`, `otp-login`, `me`, `my-flats`, `switch-flat/:flatId`, `add-flat`, `pending-requests`, `approve-request/:userFlatId`, `reject-request/:userFlatId`.
- `/api/admin`: Protected by `verifyToken` + `requireAdmin`. Covers onboarding approvals, flat accounts/pre-registration, billing (`/bills`, `/bills/generate`, `/bills/:id/status`, `/bills/:id/adjust`), expenses, incomes, notices, rules, and committee management (`/committee`, `/committee/:flatId/role`, `/committee/:flatId/toggle-admin`).
- `/api/bills`, `/api/expenses`, `/api/notices`, `/api/rules`: Resident-accessible `GET` endpoints; write operations (`POST`, `PUT`, `PATCH`, `DELETE`) are protected by `requireAdmin`.
- `/api/committee`: `GET /` (public to society members; returns `canManageCommittee`).
- `/api/dashboard`, `/api/flats`, `/api/payments`, `/api/polls`, `/api/societies`, `/api/help`.
- `/api/super-admin`: Protected by `superAdminAuth` (`SuperAdminUser`, `SuperAdminAuditLog`); manages buildings, structure, flats, financial ledger, operations parity, staff, and audit logs.

## 4. Critical Business Rules & Recent Changes
- **OTP Login (`controllers/authController.js` -> `otpLogin`):**
  - *Temporary rule:* Any phone number is authenticated if `otp === '0000'`; any other OTP returns `401 Invalid OTP code.`.
  - Unregistered phone numbers with no `flatNumber`/`buildingCode` auto-create an `OWNER` `User` (`societyId: null, flatId: null`) and receive a JWT so Flutter routes them to `/verification`.
  - `POST /api/auth/register` still enforces `societyId`/`buildingCode` and `flatNumber` for residents.
- **Role Verification (`middleware/roleCheck.js` -> `requireAdmin`):**
  - Queries live `User` (`id`, `role`, `isActive`) from DB when `req.user.userId` is present (so revoked admins are blocked immediately without waiting for JWT expiry).
- **Bill Generation Rules (`controllers/billController.js`):**
  - `resolveBillingWindow` computes `[minMonth/minYear .. currentMonth/currentYear]` in `Asia/Kolkata` from `adminUser.createdAt` / `society.createdAt`.
  - Rejects months **before** registration month (`400`) and **future** months (`400`).
  - Rejects regenerating a month that already has bills in `MaintenanceBill` (`409`).
  - `GET /api/admin/bills` (`listBills`) returns `billingMeta` (`registrationMonth`, `registrationYear`, `currentMonth`, `currentYear`, `defaultMaintenanceAmount`, `generatedMonths`).

## 5. Offline Verification Tests (`tests/`)
Run with `node tests/<file>.js` (mocked Sequelize models, no DB required):
- `tests/test_bill_generation_rules.js` — registration-month floor, future-month block, duplicate-month `409`, `billingMeta`.
- `tests/test_resident_flat_validation.js` — `otpLogin` (`0000` for any phone vs `401` non-`0000`) & `register` resident flat guards.
- `tests/test_committee_roles_and_access.js` — committee roles, Building Admin toggle, `requireAdmin` live check, last-admin guard.
- `tests/test_super_admin_parity.js` — Super Admin parity & role restrictions.
- `tests/test_flat_owner_approval_flow.js` — Flat Owner vs Building Admin join-request routing & Building Admin owner update (`PATCH /api/admin/flats/:id/owner`).
- Also in `tests/`: `test_expense_editable_rules.js`, `test_flat_uniqueness_and_accounts.js`, `test_flexible_building_architecture.js`, `test_super_admin_api.js`, `e2e_full_verification.js`, `complete_admin_and_user_flow.js`.

## 6. Changelog (Recent)
- **2026-12-14:** Split multi-user flat join-request approvals (`services/flatApprovalService.js`, `UserFlat.approvalTarget` + `UserFlat.isPrimaryOwner`): flats with a registered `ownerPhone` or approved primary owner auto-approve matching owner phones and route all other requests to `'FLAT_OWNER'` (approved/rejected by the Primary Flat Owner via `/api/auth/flat-pending-requests`, `/api/auth/flat-requests/:userFlatId/approve|reject`, and `/api/auth/flat-members/:flatId`), while Building Admin approvals (`/api/admin/pending-requests`, `/api/admin/requests/:id/approve|reject`) only receive `'BUILDING_ADMIN'` requests for ownerless flats and promote the first approved user to Primary Owner + populate `flat.ownerPhone`. Added `PATCH /api/admin/flats/:id/owner` (`flatController.updateFlatOwnerDetails`) so Building Admins can update `ownerName`, `ownerPhone`, and `residentType`. Added `tests/test_flat_owner_approval_flow.js`.
- **2026-12-09:** Included `OVERDUE` bills alongside `PENDING` in `authController.getMyFlats`, `dashboardController`, and `paymentController.myPayments`, and increased default `payments/my` pagination `limit` from `12` to `100` so multi-year (2023–2026) paid receipts and overdue bills return accurately. Generated 2023–2026 historical bills & payment records for `al meena apt` (`society_id = 6`) in Neon PostgreSQL.
- **2026-12-05:** Enforced registration-month floor, future-month block, duplicate-month `409`, and `billingMeta` in `billController.js`; relaxed `User.js` & `otpLogin` to authenticate any phone with OTP `0000` (non-`0000` fails); added `test_bill_generation_rules.js`.
- **2026-12-05 (Super Admin Structure & Parity):** Restricted `/api/flats` create/update/delete (`routes/flats.js`) and `/api/super-admin` onboarding/structure/flat+wing deletion/committee roles (`routes/superAdmin.js`, `superAdminController.js`) strictly to `SUPER_ADMIN` (`requireSuperAdminRole`), added `DELETE /flats/:flatId`, `DELETE /societies/:id/wings/:wingName`, `POST /societies/:id/structure`, plus Super Admin parity endpoints for pending requests, bill generation, expenses, incomes, notices, and rules. Updated `tests/test_super_admin_parity.js`.

## 7. Cross-Machine Handoff (Cloud Shell <-> Home Local Machine)
- **Last Session:** `2026-12-14` from **Cloud Shell**
- **Live Hosting:** `https://maintainx-nodejs.onrender.com/api` (Render + Neon PostgreSQL)
- **What Happened:**
  - Implemented Flat Owner approval routing (`services/flatApprovalService.js`, `UserFlat` `approvalTarget`/`isPrimaryOwner`, owner member endpoints in `authController.js`, and owner-only vs ownerless admin queue isolation) + Building Admin `PATCH /api/admin/flats/:id/owner` (`flatController.updateFlatOwnerDetails`).
  - Added startup DDL + backfill in `index.js` for `user_flats.is_primary_owner` and `user_flats.approval_target`.
- **Next / Open Items:**
  - Confirm `tests/test_flat_owner_approval_flow.js` runs in an environment with `node_modules` installed (`npm install` not present in Cloud Shell container).
  - Verify Render deploy exposes `/api/auth/flat-pending-requests` and `/api/admin/flats/:id/owner`.
  - Before public launch, replace the temporary `0000` OTP rule in `controllers/authController.js`.
