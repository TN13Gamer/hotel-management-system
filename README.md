# AuraStay Hotel Management System (HMS)

Full-stack Property Management System (PMS) and Guest Booking Portal built with **TypeScript**, **Hono**, **Node.js built-in SQLite (`node:sqlite`)**, **Zod**, and a responsive multi-portal web UI.

## Team (BMSIT&M — Dept. of CSE, SEPM BCS501)
- **Deetya D Kedilaya** (`1BY24CS073`)
- **Thejas Nirmal** (`1BY24CS314`)
- **Amith S Shekar** (`1TD24CS020`)
- **Yarasani Bharath Kumar Reddy** (`1TE24CS322`)

## Features
- **Guest Booking Portal (`/`)**: Real-time room availability search by check-in/check-out dates, occupancy, and category; instant GST tariff calculation (12% / 18%); online booking with booking code generation (`AUR-XXXX`); reservation lookup and printable GST Tax Invoice (`/invoice.html`).
- **Staff & Admin PMS Dashboard (`/pms.html`)**:
  - Role-Based Access Control (`Admin`, `Manager`, `Reception`, `Housekeeping`) with HMAC-SHA256 JWT tokens & scrypt password hashing.
  - Operations Overview with live Occupancy Rate, ADR, RevPAR, revenue by room category, and revenue by booking channel.
  - Room Inventory & Live Rack management.
  - Reservations workflow with strict booking state machine (`Pending -> Confirmed -> Checked In -> Checked Out -> Completed` + `Cancelled` / `No Show`), atomic SQLite transactions preventing double-booking, Wi-Fi code generation on check-in, and automatic housekeeping turnover tasks on check-out.
  - Guest CRM directory with ID proof tracking and VIP tagging.
  - Housekeeping & Maintenance task board (completing tasks automatically restores room availability).
  - Payments & Refund ledger with CSV export and Night Audit execution.

## Quick Start
```bash
npm install
npm run dev
```
Open `http://localhost:4000/` for the Guest Portal or `http://localhost:4000/pms.html` for the Staff PMS Dashboard.

### Demo Staff Accounts
- **Admin**: `admin` / `admin123`
- **Manager**: `manager` / `manager123`
- **Reception**: `reception` / `reception123`
- **Housekeeping**: `housekeeping` / `hk123`

## Automated Tests
```bash
npm test
npm run build
```
