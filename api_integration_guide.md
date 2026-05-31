# MaintainX Mobile App REST API Integration Guide

This document provides a highly detailed, comprehensive integration guide for the MaintainX REST API backend. It includes descriptions of all query parameters, request headers, parameters, and full production-ready JSON payloads for all 4 main mobile application tabs and context switching.

---

## 🌐 Base URL & Globals

- **Local Development:** `http://localhost:3000/api`
- **Device Debugging:** `http://<your_local_ip_address>:3000/api` (e.g. `http://192.168.1.10:3000/api`)

### Global Authentication Header
All private routes require passing the JSON Web Token (JWT) retrieved during authentication inside the standard Bearer authorization header.

```http
Authorization: Bearer <your_jwt_token_here>
```

---

## 1. 🏠 Home Tab & Dashboard (`GET /api/dashboard`)

### Get Dashboard Details
*   **Method / Endpoint:** `GET /api/dashboard`
*   **Access:** Private (Bearer token required)
*   **Description:** Returns the consolidated dashboard data for the active flat and society context. Includes weather-based greetings, dynamic treasury metrics, active polls, helpline contacts, and recent notices.
*   **Private Outstanding Dues Block (`myDues`):**
    *   `outstandingBalance`: Consolidated unpaid dues.
    *   `dueDateBadge`: Status banner (e.g., `"Overdue by 5 days"` or `"Due in 3 days"`).
    *   `outstandingDetails`: Month-wise itemized arrears list for detailed ledger screens.
*   **Response Payload Example:**
```json
{
  "success": true,
  "data": {
    "greeting": "Good Evening, Saad",
    "societyName": "Residenta A Wing",
    "flatNumber": "101",
    "myDues": {
      "outstandingBalance": "₹2,500",
      "dueDateBadge": "Overdue by 12 days",
      "hasArrears": true,
      "arrearsDetail": "₹1,000 overdue from past periods",
      "dueDate": "2023-09-10T00:00:00.000Z",
      "outstandingDetails": [
        {
          "id": "bill-uuid-1",
          "month": "September 2023",
          "amount": "₹1,000",
          "dueDate": "2023-09-10",
          "status": "Overdue"
        },
        {
          "id": "bill-uuid-2",
          "month": "October 2023 Bill",
          "amount": "₹1,500",
          "dueDate": "2023-10-10",
          "status": "Current"
        }
      ]
    },
    "treasury": {
      "expectedCollected": "₹375,000",
      "actualCollected": "₹300,000",
      "spent": "₹102,000",
      "netBalance": "₹198,000",
      "collectionPercentage": 80
    },
    "announcements": [
      {
        "id": "notice-uuid-1",
        "tag": "Urgent",
        "title": "Water Supply Interruption",
        "timestamp": "Today, 10:00 AM"
      }
    ],
    "polls": [
      {
        "id": "poll-uuid-1",
        "question": "Allow visitor parking inside building premises?",
        "totalVotes": 48,
        "isVoted": true,
        "selectedOption": "YES",
        "options": [
          { "option": "YES", "count": 32, "percentage": 67 },
          { "option": "NO", "count": 16, "percentage": 33 }
        ]
      }
    ],
    "helpline": [
      { "id": 1, "name": "Security Gate Guard", "number": "+91 99999 11111", "type": "Urgent" },
      { "id": 2, "name": "Society Electrician", "number": "+91 99999 22222", "type": "Maintenance" }
    ]
  }
}
```

---

## 2. 💳 Billing Tab & Payment History (`GET /api/payments/my`)

### Get Owner Billing & Past Payments History
*   **Method / Endpoint:** `GET /api/payments/my`
*   **Access:** Private Owner (Bearer token required)
*   **Description:** Consolidates active unpaid dues in the header block and loads a searchable, paginated payment transaction ledger.
*   **Query Parameters:**
    *   `year` (number, optional): Filters payments only from the specified year (e.g. `?year=2023`).
    *   `search` (string, optional): Case-insensitive search matches on Transaction ID, Payment Method (e.g. `net` matches NET_BANKING), Amount, and Month names (e.g. `sep` matches September).
    *   `page` (number, optional, default: `1`): Pagination page offset.
    *   `limit` (number, optional, default: `12`): Number of records per page.
*   **Response Payload Example:**
```json
{
  "success": true,
  "metadata": {
    "outstandingBalance": "₹2,500",
    "dueDateBadge": "Overdue by 12 days",
    "hasArrears": true,
    "arrearsDetail": "Includes ₹1,000 outstanding arrears from Sep 2023.",
    "dueDate": "2023-09-10",
    "dueInDaysText": "Due in 12 days"
  },
  "availableYears": [2030, 2023],
  "pagination": {
    "totalItems": 2,
    "currentPage": 1,
    "totalPages": 1,
    "limit": 12
  },
  "data": [
    {
      "id": "pay-uuid-1",
      "month": "June 2030",
      "amount": "₹1,500",
      "paidDate": "Paid Jun 01, 2026",
      "method": "NET_BANKING",
      "transactionId": "TXN-EE36336D9424",
      "receiptNo": "REC-PAY-EE36336D9424"
    },
    {
      "id": "pay-uuid-2",
      "month": "September 2023",
      "amount": "₹1,000",
      "paidDate": "Paid Jun 01, 2026",
      "method": "UPI",
      "transactionId": "TXN-51077FE7ADA4",
      "receiptNo": "REC-PAY-51077FE7ADA4"
    }
  ]
}
```

### Record checkout payment (Pay Bill)
*   **Method / Endpoint:** `POST /api/payments`
*   **Body:**
```json
{
  "billId": "bill-uuid-here",
  "method": "UPI" // UPI, NET_BANKING, CARD, CASH
}
```

---

## 3. ⚖️ Society Expenses Tab (`GET /api/expenses`)

### Get Society Expenses & Ledger
*   **Method / Endpoint:** `GET /api/expenses`
*   **Access:** Private (Bearer token required)
*   **Description:** Retrieves society spent details, category percentages, last-period relative indicators, and formatted ledger cards.
*   **Query Parameters:**
    *   `year` (number, optional): Query all expenses across the target year.
    *   `month` (number, optional): Query a specific month (requires year).
    *   `category` (string, optional): Filter by spending category (e.g. `ELECTRICITY`, `WATER`, `CLEANING`, `AMC`, `REPAIRS`, `SECURITY`, `LIFT`, `OTHER`).
*   **Parameters Fallbacks / Behaviors:**
    *   *No Parameters:* Defaults to the latest month and year that contains expenses in this society.
    *   *Year Only Filter (`?year=2023`):* Retrieves all expenses in 2023 across all months. The `metadata.comparisonText` automatically evaluates Year-over-Year spending vs `2022` (e.g., `"↓ 50% vs last year"`).
    *   *Month & Year Filter (`?month=10&year=2023`):* Retrieves October 2023 expenses, and `metadata.comparisonText` evaluates Month-over-Month spending vs September 2023 (e.g., `"↓ 12% vs last month"`).
*   **Response Payload Example (Year Filter):**
```json
{
  "success": true,
  "metadata": {
    "filterPeriod": "2023",
    "totalExpenses": "₹2,49,954.54",
    "comparisonText": "↓ 50% vs last year",
    "breakdown": [
      {
        "category": "SECURITY",
        "label": "Security",
        "amount": 132954.54,
        "percentage": 53
      },
      {
        "category": "ELECTRICITY",
        "label": "Electricity",
        "amount": 45000,
        "percentage": 18
      }
    ]
  },
  "availableMonths": ["Oct 2023", "Sep 2023"],
  "availableYears": [2023, 2022],
  "data": [
    {
      "id": "exp-uuid-1",
      "title": "Electricity Bill",
      "subtitle": "Common areas & lifts",
      "amount": "₹45,000",
      "date": "Paid on Oct 05",
      "category": "ELECTRICITY"
    }
  ]
}
```

---

## 4. 📢 Notices & Events Tab (`GET /api/notices`)

### Get Notices & Alerts List
*   **Method / Endpoint:** `GET /api/notices`
*   **Access:** Private (Bearer token required)
*   **Description:** Returns dynamic notices list. If the database is empty for the society, the backend **automatically auto-seeds 3 default mock notices** matching the UI screen cards.
*   **Query Parameters:**
    *   `type` (string, optional): Case-insensitive filter pill mapping:
        *   `urgent` or `alert` -> maps to database `ALERT`
        *   `maintenance` or `announcement` -> maps to database `ANNOUNCEMENT`
        *   `event` -> maps to database `EVENT`
        *   `notice` -> maps to database `NOTICE`
        *   `all` or unspecified -> loads all notices.
*   **Renders Mapped Labels & Dynamic Relative Timestamps:**
    *   `tag`: maps from `type` (`ALERT` -> `'Urgent'`, `ANNOUNCEMENT` -> `'Maintenance'`, `EVENT` -> `'Event'`).
    *   `timestamp`: Relative calculated time (e.g. `"Today, 10:00 AM"`, `"Yesterday"`, or `"Oct 10, 2023"`).
*   **Response Payload Example:**
```json
{
  "success": true,
  "count": 3,
  "data": [
    {
      "id": "notice-uuid-1",
      "tag": "Urgent",
      "title": "Water Supply Interruption",
      "body": "Water supply will be suspended tomorrow from 10 AM to 4 PM for overhead tank cleaning. Please plan ahead and store sufficient water.",
      "timestamp": "Today, 10:00 AM",
      "type": "ALERT",
      "createdAt": "2026-06-01T04:30:00.000Z",
      "postedBy": {
        "name": "Saad",
        "role": "OWNER"
      }
    },
    {
      "id": "notice-uuid-2",
      "tag": "Maintenance",
      "title": "Lift A Servicing",
      "body": "Lift A in the main wing will be under routine maintenance on Saturday. Please use Lift B during this period.",
      "timestamp": "Yesterday",
      "type": "ANNOUNCEMENT",
      "createdAt": "2026-05-30T18:47:25.892Z",
      "postedBy": {
        "name": "Saad",
        "role": "OWNER"
      }
    }
  ]
}
```

---

## 5. 👤 Profile & Connected Flats (`/auth`)

### Get Current Logged-in User Profile (`GET /auth/me`)
*   **Method / Endpoint:** `GET /auth/me`
*   **Access:** Private (Bearer token required)
*   **Description:** Returns current user details including their active Flat wing context.
*   **Response Payload Example:**
```json
{
  "success": true,
  "data": {
    "id": "user-uuid-1",
    "societyId": 18,
    "flatId": "flat-uuid-1",
    "name": "Saad",
    "email": "saad.v@example.com",
    "phone": "+91 98765 43210",
    "role": "ADMIN", // ADMIN toggle check
    "isActive": true,
    "society": {
      "id": 18,
      "name": "Residenta",
      "city": "Mumbai",
      "address": "101 Mumbai Central"
    },
    "flat": {
      "id": "flat-uuid-1",
      "flatNumber": "101",
      "floor": null,
      "wing": "A" // Displays "Active Wing: Flat A101 • Residenta"
    }
  }
}
```

### Get My Connected Flats (`GET /auth/my-flats`)
*   **Method / Endpoint:** `GET /auth/my-flats`
*   **Access:** Private (Bearer token required)
*   **Description:** Fetches all flats registered/mapped to the user across societies, including individual due summaries, and an `isActive` boolean indicator to render the "Active" card green badge.
*   **Response Payload Example:**
```json
{
  "success": true,
  "count": 1,
  "data": [
    {
      "flatId": "flat-uuid-1",
      "flatNo": "101",
      "buildingName": "Residenta",
      "buildingCode": "900504",
      "city": "Mumbai",
      "address": "101 Mumbai Central",
      "dues": "₹0",
      "dueDateText": "No Outstanding Dues",
      "status": "Paid",
      "currentDues": "₹0",
      "arrears": "₹0",
      "arrearsMonth": "",
      "outstandingDetails": [],
      "role": "OWNER",
      "isActive": true // Render green checkmark
    }
  ]
}
```

### Switch Active Flat Context (`POST /auth/switch-flat/:flatId`)
*   **Method / Endpoint:** `POST /auth/switch-flat/:flatId`
*   **Access:** Private (Bearer token required)
*   **Description:** Switches the active flat and society context of the user inside the database, immediately swapping dues, ledger items, and announcements for all endpoints.
*   **Parameters:**
    *   `:flatId` (UUID, required): The target flat UUID to switch context to.
*   **Response:**
```json
{
  "success": true,
  "message": "Switched active flat successfully.",
  "data": {
    "user": {
      "id": "user-uuid-1",
      "societyId": 18,
      "flatId": "flat-uuid-1",
      "name": "Saad",
      "email": "saad.v@example.com",
      "role": "ADMIN"
    },
    "token": "new-jwt-token-with-updated-context-claims"
  }
}
```
