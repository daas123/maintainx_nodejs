# MaintainX Mobile App API Integration Guide

This document provides all necessary details for a mobile developer to integrate the MaintainX backend API.

## Base URL
**Local Development:** `http://localhost:3000/api`
*(Note: Change `localhost` to the local IP address of the machine running the server when testing on a physical mobile device, e.g., `http://192.168.1.5:3000/api`)*

## Global Authentication Headers
All endpoints marked as **Private**, **Admin**, or **Owner** require a Bearer token in the `Authorization` header.

**Header Format:**
```http
Authorization: Bearer <your_jwt_token_here>
```

---

## 1. Authentication (`/auth`)

### Register
**Endpoint:** `POST /auth/register`
**Access:** Public
**Description:** Register a new user (either ADMIN or OWNER).
**Body:**
```json
{
  "name": "Ravi",
  "email": "user@example.com",
  "password": "secret_password",
  "societyId": "uuid-of-society",
  "role": "ADMIN",          // "ADMIN" or "OWNER"
  "flatNumber": "101",      // Required if role is "OWNER"
  "adminCode": "A1B2C3D4"   // Required if role is "ADMIN"
}
```

### Login
**Endpoint:** `POST /auth/login`
**Access:** Public
**Description:** Authenticate and retrieve a JWT token.
**Body:**
```json
{
  "email": "user@example.com",
  "password": "secret_password"
}
```

### Get Current User Profile
**Endpoint:** `GET /auth/me`
**Access:** Private
**Description:** Retrieves the logged-in user's profile details based on the JWT token.

### Update Profile
**Endpoint:** `PUT /auth/me`
**Access:** Private
**Description:** Update user profile.
**Body:** *(All fields are optional)*
```json
{
  "name": "New Name",
  "phone": "9876543210",
  "currentPassword": "old_password",
  "newPassword": "new_password"
}
```

---

## 2. Societies (`/societies`)

### Register New Society
**Endpoint:** `POST /societies/`
**Access:** Public
**Description:** Creates a new society and returns an `adminCode` which must be saved immediately.
**Body:**
```json
{
  "name": "Sunshine Apartments",
  "address": "123 Main Street",
  "city": "Mumbai"
}
```

### Get All Societies
**Endpoint:** `GET /societies/`
**Access:** Public
**Description:** Used for populating dropdowns during user registration.

### Get Society Details
**Endpoint:** `GET /societies/:id`
**Access:** Private

---

## 3. Flats (`/flats`)

### Add Flat
**Endpoint:** `POST /flats/`
**Access:** Admin
**Body:**
```json
{
  "flatNumber": "101",
  "floor": 1 // Optional
}
```

### Get All Flats
**Endpoint:** `GET /flats/`
**Access:** Admin
**Query Parameters:**
- `isActive` (boolean, optional)
- `floor` (number, optional)

### Update Flat
**Endpoint:** `PUT /flats/:id`
**Access:** Admin
**Body:** *(All fields are optional)*
```json
{
  "flatNumber": "102",
  "floor": 1,
  "isActive": true
}
```

### Deactivate Flat (Soft Delete)
**Endpoint:** `DELETE /flats/:id`
**Access:** Admin

---

## 4. Expenses (`/expenses`)

### Record an Expense
**Endpoint:** `POST /expenses/`
**Access:** Admin
**Body:**
```json
{
  "category": "ELECTRICITY", // ELECTRICITY, WATER, CLEANING, AMC, REPAIRS, SECURITY, LIFT, OTHER
  "amount": 5000.00,
  "month": 4,
  "year": 2025,
  "description": "Lobby lighting bill" // Optional
}
```

### Get Expenses List
**Endpoint:** `GET /expenses/`
**Access:** Private
**Query Parameters:**
- `month` (number, optional)
- `year` (number, optional)
- `category` (string, optional)

### Get Expenses Summary
**Endpoint:** `GET /expenses/summary`
**Access:** Private
**Query Parameters:**
- `month` (number, optional)
- `year` (number, optional)

---

## 5. Bills (`/bills`)

### Auto-Generate Monthly Bills
**Endpoint:** `POST /bills/generate`
**Access:** Admin
**Description:** Divides total expenses by active flats and generates bills.
**Body:**
```json
{
  "month": 4,
  "year": 2025,
  "dueDayOfMonth": 10,     // Optional
  "lateFeeAmount": 50,     // Optional
  "overrideAmount": 1500   // Optional: Set a fixed amount instead of calculating
}
```

### Get All Bills (Admin)
**Endpoint:** `GET /bills/`
**Access:** Admin
**Query Parameters:**
- `month` (number, optional)
- `year` (number, optional)
- `status` (string, optional) - PENDING, PAID, OVERDUE

### Get My Bills (Owner)
**Endpoint:** `GET /bills/my`
**Access:** Owner
**Query Parameters:**
- `month` (number, optional)
- `year` (number, optional)

### Update Bill Status Manually
**Endpoint:** `PATCH /bills/:id/status`
**Access:** Admin
**Body:**
```json
{
  "status": "PAID" // PENDING, PAID, OVERDUE
}
```

---

## 6. Payments (`/payments`)

### Record a Payment
**Endpoint:** `POST /payments/`
**Access:** Owner
**Description:** Paying a bill automatically marks the bill as PAID.
**Body:**
```json
{
  "billId": "uuid-of-the-bill",
  "method": "UPI" // UPI, CARD, CASH, NET_BANKING
}
```

### Get My Payments (Owner)
**Endpoint:** `GET /payments/my`
**Access:** Owner

### Get All Payments (Admin)
**Endpoint:** `GET /payments/`
**Access:** Admin
**Query Parameters:**
- `status` (string, optional) - SUCCESS, FAILED
- `method` (string, optional)

### Get Collections Report
**Endpoint:** `GET /payments/report`
**Access:** Admin
**Query Parameters:**
- `month` (number, optional)
- `year` (number, optional)

---

## 7. Notices (`/notices`)

### Create Notice
**Endpoint:** `POST /notices/`
**Access:** Admin
**Body:**
```json
{
  "title": "Water Supply Interruption",
  "body": "Water will be cut off on Saturday 10 AM to 12 PM.",
  "type": "ALERT" // NOTICE, ANNOUNCEMENT, ALERT, EVENT (Optional)
}
```

### Get Notices
**Endpoint:** `GET /notices/`
**Access:** Private
**Query Parameters:**
- `type` (string, optional)
- `limit` (number, optional, default: 20)

### Update Notice
**Endpoint:** `PUT /notices/:id`
**Access:** Admin
**Body:**
```json
{
  "title": "Updated Title",
  "body": "Updated details",
  "type": "ANNOUNCEMENT"
}
```

### Delete Notice
**Endpoint:** `DELETE /notices/:id`
**Access:** Admin

---

## 8. Rules (`/rules`)

### Create Rule
**Endpoint:** `POST /rules/`
**Access:** Admin
**Body:**
```json
{
  "title": "Parking Rules",
  "description": "Visitor parking is limited to 2 hours.",
  "order": 1 // Optional sorting order
}
```

### Get Rules
**Endpoint:** `GET /rules/`
**Access:** Private
**Description:** Returns rules sorted by the `order` field.

### Update Rule
**Endpoint:** `PUT /rules/:id`
**Access:** Admin
**Body:**
```json
{
  "title": "Updated Rule",
  "description": "Updated details",
  "order": 2
}
```

### Delete Rule
**Endpoint:** `DELETE /rules/:id`
**Access:** Admin
