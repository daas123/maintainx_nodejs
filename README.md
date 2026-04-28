# MaintainX API

> **Multi-tenant Society Maintenance Management System**  
> Node.js · Express · PostgreSQL · Sequelize · JWT

---

## 🏗 Architecture

```
Society (Building)
 ├── Flats  (101, 102, 201, …)
 │    └── Owner (User with role=OWNER)
 │         ├── MaintenanceBills  (one per flat per month)
 │         │    └── Payment  (one per bill)
 ├── Expenses  (electricity, water, AMC …)
 ├── Notices   (announcements, alerts, events)
 └── Rules     (building regulations)
```

Each Society is **fully isolated** — every query filters on `societyId` from the JWT, so data never leaks across buildings.

---

## ⚙️ Tech Stack

| Layer | Choice |
|-------|--------|
| Runtime | Node.js (v18+) |
| Framework | Express 5 |
| ORM | Sequelize 6 |
| Database | PostgreSQL |
| Auth | JWT + bcryptjs |
| Dev server | nodemon |

---

## 🚀 Setup

### 1. Clone & install
```bash
npm install
```

### 2. Configure environment
```bash
cp .env.example .env
```

Edit `.env` and set your PostgreSQL connection URL:
```env
# Local PostgreSQL
DATABASE_URL="postgresql://postgres:yourpassword@localhost:5432/maintainx"

# Neon (cloud, free tier)
DATABASE_URL="postgresql://user:pass@ep-xxxx.neon.tech/maintainx?sslmode=require"

# Supabase (cloud, free tier)
DATABASE_URL="postgresql://postgres:pass@db.xxxx.supabase.co:5432/postgres"

JWT_SECRET="your-very-long-random-secret-key"
JWT_EXPIRES_IN="7d"
PORT=3000
NODE_ENV=development
```

### 3. Start (tables are auto-created)
```bash
npm run dev        # development (auto-restarts, auto-syncs tables)
npm start          # production
```

> On first run, Sequelize will automatically **CREATE** all 8 tables.  
> On subsequent runs with `NODE_ENV=development`, it uses `ALTER` to apply schema changes safely.

---

## 📁 Project Structure

```
maintainx_nodejs/
├── index.js                  ← entry point (connect DB → sync → listen)
├── .env                      ← your secrets (never commit)
├── .env.example              ← template
├── config/
│   └── db.js                 ← Sequelize instance
├── models/
│   ├── index.js              ← all associations defined here
│   ├── Society.js
│   ├── Flat.js
│   ├── User.js
│   ├── Expense.js
│   ├── MaintenanceBill.js
│   ├── Payment.js
│   ├── Notice.js
│   └── Rule.js
├── middleware/
│   ├── auth.js               ← JWT verifyToken
│   └── roleCheck.js          ← requireAdmin guard
├── controllers/
│   ├── authController.js
│   ├── societyController.js
│   ├── flatController.js
│   ├── expenseController.js
│   ├── billController.js
│   ├── paymentController.js
│   ├── noticeController.js
│   └── ruleController.js
└── routes/
    ├── auth.js
    ├── societies.js
    ├── flats.js
    ├── expenses.js
    ├── bills.js
    ├── payments.js
    ├── notices.js
    └── rules.js
```

---

## 🔐 Authentication

All protected routes require:
```
Authorization: Bearer <token>
```

JWT payload:
```json
{ "userId": "...", "societyId": "...", "role": "ADMIN|OWNER", "flatId": "..." }
```

---

## 📡 API Reference

### Auth — `/api/auth`

| Method | Path | Access | Body |
|--------|------|--------|------|
| POST | `/register` | Public | `name, email, password, societyId, role, flatNumber?, adminCode?` |
| POST | `/login` | Public | `email, password` |
| GET | `/me` | Private | — |
| PUT | `/me` | Private | `name?, phone?, currentPassword?, newPassword?` |

**Register as Admin:**
```json
{ "name": "Ravi", "email": "admin@bldg.com", "password": "secret",
  "societyId": "abc123", "role": "ADMIN", "adminCode": "A1B2C3D4" }
```

**Register as Owner:**
```json
{ "name": "Priya", "email": "priya@gmail.com", "password": "secret",
  "societyId": "abc123", "role": "OWNER", "flatNumber": "101" }
```

---

### Societies — `/api/societies`

| Method | Path | Access | Body |
|--------|------|--------|------|
| POST | `/` | Public | `name, address, city` |
| GET | `/` | Public | — (registration dropdown) |
| GET | `/:id` | Private | — |

> ⚠️ `POST /` returns the `adminCode` **once** — save it immediately!

---

### Flats — `/api/flats`

| Method | Path | Access | Body / Query |
|--------|------|--------|-------------|
| POST | `/` | Admin | `flatNumber, floor?` |
| GET | `/` | Admin | `?isActive=true&floor=2` |
| GET | `/:id` | Private | — |
| PUT | `/:id` | Admin | `flatNumber?, floor?, isActive?` |
| DELETE | `/:id` | Admin | — (soft deactivate) |

---

### Expenses — `/api/expenses`

| Method | Path | Access | Body / Query |
|--------|------|--------|-------------|
| POST | `/` | Admin | `category, amount, month, year, description?` |
| GET | `/` | Private | `?month=4&year=2025&category=ELECTRICITY` |
| GET | `/summary` | Private | `?year=2025&month=4` |
| PUT | `/:id` | Admin | any field |
| DELETE | `/:id` | Admin | — |

**Categories:** `ELECTRICITY WATER CLEANING AMC REPAIRS SECURITY LIFT OTHER`

**Summary response includes:**
- Total amount
- Breakdown by category with % share
- Month-wise totals for the year

---

### Bills — `/api/bills`

| Method | Path | Access | Body / Query |
|--------|------|--------|-------------|
| POST | `/generate` | Admin | `month, year, dueDayOfMonth?, lateFeeAmount?, overrideAmount?` |
| GET | `/` | Admin | `?month=4&year=2025&status=PENDING` |
| GET | `/my` | Owner | `?month=4&year=2025` |
| GET | `/:id` | Private | — |
| PATCH | `/:id/status` | Admin | `status: PENDING\|PAID\|OVERDUE` |

> Bill amount = Total expenses for month ÷ Active flat count  
> Use `overrideAmount` to set a fixed per-flat amount instead.

---

### Payments — `/api/payments`

| Method | Path | Access | Body / Query |
|--------|------|--------|-------------|
| POST | `/` | Owner | `billId, method` |
| GET | `/my` | Owner | — |
| GET | `/` | Admin | `?status=SUCCESS&method=UPI` |
| GET | `/report` | Admin | `?year=2025&month=4` |

**Methods:** `UPI CARD CASH NET_BANKING`

Payment is **atomic** — bill status flips to `PAID` in the same DB transaction.

---

### Notices — `/api/notices`

| Method | Path | Access | Body / Query |
|--------|------|--------|-------------|
| POST | `/` | Admin | `title, body, type?` |
| GET | `/` | Private | `?type=ANNOUNCEMENT&limit=20` |
| PUT | `/:id` | Admin | `title?, body?, type?` |
| DELETE | `/:id` | Admin | — |

**Types:** `NOTICE ANNOUNCEMENT ALERT EVENT`

---

### Rules — `/api/rules`

| Method | Path | Access | Body |
|--------|------|--------|------|
| POST | `/` | Admin | `title, description, order?` |
| GET | `/` | Private | — (sorted by `order`) |
| PUT | `/:id` | Admin | `title?, description?, order?` |
| DELETE | `/:id` | Admin | — |

---

## 🔄 Typical First-Run Flow

```
1. POST /api/societies          → get societyId + adminCode
2. POST /api/auth/register      → register admin (role=ADMIN, adminCode required)
3. POST /api/flats × N          → add all flats (101, 102, 201 …)
4. POST /api/auth/register × N  → register flat owners
5. POST /api/expenses × N       → add this month's bills (electricity, water …)
6. POST /api/bills/generate     → auto-generate bills for all active flats
7. GET  /api/bills/my           → owner sees their bill
8. POST /api/payments           → owner pays
9. GET  /api/payments/report    → admin sees collection summary
```

---

## 🗄 Database

Tables are auto-created on startup. To view data in a GUI:
- **TablePlus** / **DBeaver** — connect with your DATABASE_URL
- **Supabase** — built-in table editor

To export all data (SQL):
```bash
pg_dump -d maintainx > backup.sql
```

---

## 📦 Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | ✅ | PostgreSQL connection string |
| `JWT_SECRET` | ✅ | Min 32 chars, keep secret |
| `JWT_EXPIRES_IN` | No | Default: `7d` |
| `PORT` | No | Default: `3000` |
| `NODE_ENV` | No | `development` or `production` |
