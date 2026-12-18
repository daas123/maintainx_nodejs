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
  - `resolveBillingWindow` computes `[minMonth/minYear .. maxBillableMonth/maxBillableYear]` in `Asia/Kolkata`, where `maxBillable` is the **latest completed calendar month** (`currentMonth - 1`, e.g. in Dec only up to Nov; Dec unlocks in Jan).
  - Enforces **ordered sequential billing** (`Nov -> Dec -> Jan`) via `nextBillableMonth/Year`: rejects months before registration month (`400`), current in-progress / future months (`400`), out-of-order skipped months (`400`), and duplicate already-generated months (`409`).
  - `GET /api/admin/bills` (`listBills`) returns `billingMeta` (`registrationMonth`, `registrationYear`, `currentMonth`, `currentYear`, `maxBillableMonth`, `maxBillableYear`, `nextBillableMonth`, `nextBillableYear`, `defaultMaintenanceAmount`, `generatedMonths`).
- **Expense Edit Rules (`controllers/expenseController.js`):**
  - Building Admins can edit/delete expenses **only for the current unbilled month** (`month/year === currentMonth/currentYear` and `MaintenanceBill.count === 0`). Once bills are generated or the month closes, only **Super Admin** (`/api/super-admin/expenses/:expenseId`) can edit/delete.

## 5. Offline Verification Tests (`tests/`)
Run with `node tests/<file>.js` (mocked Sequelize models, no DB required):
- `tests/test_bill_generation_rules.js` — registration-month floor, future-month block, duplicate-month `409`, `billingMeta`.
- `tests/test_resident_flat_validation.js` — `otpLogin` (`0000` for any phone vs `401` non-`0000`) & `register` resident flat guards.
- `tests/test_committee_roles_and_access.js` — committee roles, Building Admin toggle, `requireAdmin` live check, last-admin guard.
- `tests/test_super_admin_parity.js` — Super Admin parity & role restrictions.
- `tests/test_flat_owner_approval_flow.js` — Flat Owner vs Building Admin join-request routing & Building Admin owner update (`PATCH /api/admin/flats/:id/owner`).
- `tests/test_admin_discrepancy_fixes.js` — Phone `+91` normalization, cross-society owner sync, `APPROVED`-only admin promotion, `POST /admin/flats/:id/accounts`, `maxAccounts >= activeCount` guard, and multi-building Admin discovery/sorting (`getMyFlats` + `getMe`).
- Also in `tests/`: `test_expense_editable_rules.js`, `test_flat_uniqueness_and_accounts.js`, `test_flexible_building_architecture.js`, `test_super_admin_api.js`, `e2e_full_verification.js`, `complete_admin_and_user_flow.js`.

## 6. Changelog (Recent)
- **2026-12-18 (Multi-Building Admin Discovery & Active Context):** Updated `controllers/authController.js` (`_syncUserPhoneOwnedFlats`, `_extractAdminBuildingsFromMappings`, `otpLogin`, `login`, `getMe`, `getMyFlats`, `switchFlat`) so phone-matched flats and Admin access are discovered across ALL societies (with normalized `+91`/10-digit matching), `getMyFlats` returns `societyId`, `adminBuildings`, standalone admin building fallbacks, and prioritizes active + Admin buildings first, and `getMe` returns `hasAnyAdminAccess` + `adminBuildings`. Updated `tests/test_admin_discrepancy_fixes.js`.
- **2026-12-15 (Ordered Arrears Billing & Strict Unbilled Expense Locking):** Updated `expenseController.js` so Building Admins can edit/delete expenses strictly in the **current calendar month only before bills are generated** (rejects past months and billed months with `403`, directing those to Super Admin `/api/super-admin/expenses/:expenseId`). Updated `billController.js` so Building Admins generate bills only up to the **latest completed month** (`maxBillable = current - 1`, e.g. in Dec up to Nov; Dec unlocks in Jan) and in strict **chronological order** (`Nov -> Dec -> Jan`, via `nextBillableMonth/Year` in `billingMeta`). Updated `tests/test_expense_editable_rules.js` and `tests/test_bill_generation_rules.js`.
- **2026-12-15 (Expense Editability):** Updated `expenseController.js` (`listExpenses`, `updateExpense`, `deleteExpense`) so Building Admins can edit and delete recorded society expenses across any period even after maintenance bills have been generated (`isEditable: true`, while keeping informational `isBilled` status and adding `month`/`year` update support + `parseInt` `societyId` checks). Updated `tests/test_expense_editable_rules.js`.
- **2026-12-15:** Audited and rectified Building Admin discrepancies across backend routes & controllers: normalized `+91`/10-digit phones and removed cross-society lock in `flatApprovalService.js`, added `POST /api/admin/flats/:id/accounts` (`flatController.addFlatAccount`) so secondary resident links never overwrite `Flat.ownerPhone`, guarded `updateFlatAccountsLimit` against going below active approved count, restricted `syncFlatAdminUsers` to `APPROVED` owners, enforced `requireAdmin` on `routes/auth.js` admin endpoints and `routes/polls.js` `/create`, mounted `PUT /admin/incomes/:id`, `PUT /admin/notices/:id`, `PUT /admin/rules/:id`, returned refreshed JWT in `getMe`, fixed `switchFlat` standalone-admin role reset, included `ownerName`/`ownerPhone` & `particulars` in `billController.js`, accepted `isRecurring` on `updateExpense`, replicated recurring incomes on unfiltered `listIncomes`, fixed `getSociety` string/int society comparison, and removed fake fallback totals (`375000`/`198000`/`Sep 2023`) from `dashboardController.js`. Added `tests/test_admin_discrepancy_fixes.js`.
- **2026-12-14:** Split multi-user flat join-request approvals (`services/flatApprovalService.js`, `UserFlat.approvalTarget` + `UserFlat.isPrimaryOwner`): flats with a registered `ownerPhone` or approved primary owner auto-approve matching owner phones and route all other requests to `'FLAT_OWNER'` (approved/rejected by the Primary Flat Owner via `/api/auth/flat-pending-requests`, `/api/auth/flat-requests/:userFlatId/approve|reject`, and `/api/auth/flat-members/:flatId`), while Building Admin approvals (`/api/admin/pending-requests`, `/api/admin/requests/:id/approve|reject`) only receive `'BUILDING_ADMIN'` requests for ownerless flats and promote the first approved user to Primary Owner + populate `flat.ownerPhone`. Added `PATCH /api/admin/flats/:id/owner` (`flatController.updateFlatOwnerDetails`) so Building Admins can update `ownerName`, `ownerPhone`, and `residentType`. Added `tests/test_flat_owner_approval_flow.js`.
- **2026-12-09:** Included `OVERDUE` bills alongside `PENDING` in `authController.getMyFlats`, `dashboardController`, and `paymentController.myPayments`, and increased default `payments/my` pagination `limit` from `12` to `100` so multi-year (2023–2026) paid receipts and overdue bills return accurately. Generated 2023–2026 historical bills & payment records for `al meena apt` (`society_id = 6`) in Neon PostgreSQL.
- **2026-12-05:** Enforced registration-month floor, future-month block, duplicate-month `409`, and `billingMeta` in `billController.js`; relaxed `User.js` & `otpLogin` to authenticate any phone with OTP `0000` (non-`0000` fails); added `test_bill_generation_rules.js`.
- **2026-12-05 (Super Admin Structure & Parity):** Restricted `/api/flats` create/update/delete (`routes/flats.js`) and `/api/super-admin` onboarding/structure/flat+wing deletion/committee roles (`routes/superAdmin.js`, `superAdminController.js`) strictly to `SUPER_ADMIN` (`requireSuperAdminRole`), added `DELETE /flats/:flatId`, `DELETE /societies/:id/wings/:wingName`, `POST /societies/:id/structure`, plus Super Admin parity endpoints for pending requests, bill generation, expenses, incomes, notices, and rules. Updated `tests/test_super_admin_parity.js`.

## 7. Cross-Machine Handoff (Cloud Shell <-> Home Local Machine)
- **Last Session:** `2026-12-18` from **Cloud Shell**
- **Live Hosting:** `https://maintainx-nodejs.onrender.com/api` (Render + Neon PostgreSQL)
- **What Happened:**
  - Implemented multi-building Admin discovery (`_syncUserPhoneOwnedFlats`), normalized `otpLogin` phone lookup, and `adminBuildings`/`hasAnyAdminAccess` payloads in `controllers/authController.js`.
- **Next / Open Items:**
  - Confirm `tests/test_admin_discrepancy_fixes.js` and `tests/test_flat_owner_approval_flow.js` pass in an environment with `node_modules` installed (`npm install` not present in Cloud Shell container).
  - Verify Render auto-deploy exposes `POST /api/admin/flats/:id/accounts` and `PUT /api/admin/incomes/:id`.
  - Before public launch, replace the temporary `0000` OTP rule in `controllers/authController.js`.
