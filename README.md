# Hotel & Homestay Management System

A production-ready, single-property Hotel & Homestay Management System built with React, TypeScript, Bootstrap 5, Node.js, Express, Prisma, PostgreSQL, and PDFKit.

## Key Features
- **Authentication & RBAC**: JWT access tokens, rotating HTTP-only refresh token cookies, session management, password reset, and backend role permissions (`ADMIN`, `RECEPTIONIST`, `ACCOUNTANT`).
- **Room & Pricing Engine**: Dynamic room types and rooms, maintenance/hold blocks, effective-dated rate plans supporting hourly & nightly tariffs, grace periods, rounding policies, early check-in / late checkout rules, immutable booking pricing snapshots, and authorized price overrides.
- **Bookings, Calendar & Double-Booking Prevention**: Hourly and nightly reservations, walk-in check-ins, room transfers, stay extensions, visual room × date calendar, and database-level PostgreSQL `btree_gist` range exclusion constraints preventing concurrent double bookings.
- **Billing, GST, Payments & Immutable Invoices**: Decimal-safe (`decimal.js`) backend billing engine, configurable GST registration & tariff slabs (CGST/SGST), additional stay charges, advance/partial/final payments, refunds, immutable PDF invoices & payment receipts (PDFKit), and credit notes.
- **Expenses & Reporting**: Operating expense tracking with optional receipt uploads, live database-driven dashboard, and 10 operational/financial reports with PDF & Excel (`.xlsx`) export.

## Project Structure
- `backend/` — Express + TypeScript REST API (`/api/v1`), Prisma schema & migrations, PDF/Excel generators, Vitest + Supertest test suite.
- `frontend/` — React + Vite + TypeScript + Bootstrap 5 UI with Lucide icons and Chart.js.
- `docs/` — [API.md](docs/API.md), [AUTH_AND_PERMISSIONS.md](docs/AUTH_AND_PERMISSIONS.md), [DEPLOYMENT.md](docs/DEPLOYMENT.md), [BACKUP_AND_RESTORE.md](docs/BACKUP_AND_RESTORE.md).
- `scripts/` — PostgreSQL backup & restore scripts (`backup-db.ps1`, `backup-db.sh`, `restore-db.sh`).

## Local Setup & Running

### Prerequisites
- Node.js 20+
- PostgreSQL 15+ (tested on PostgreSQL 18)

### 1. Backend Setup
```bash
cd backend
cp .env.example .env
# Edit backend/.env with your PostgreSQL DATABASE_URL and strong JWT secrets
npm install
npx prisma migrate deploy
npx prisma generate
npm run prisma:seed
npm run dev
```
The API server starts on `http://localhost:4000`.

### 2. Frontend Setup
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```
The frontend opens on `http://localhost:5173`.

### Default Seeded Credentials (Development)
- **Admin / Owner**: `admin@homestay.local` / `Admin@12345`
- **Receptionist**: `reception@homestay.local` / `Staff@12345`
- **Accountant**: `accounts@homestay.local` / `Staff@12345`

## Production Builds
```bash
# Backend
cd backend && npm run build && npm start

# Frontend
cd frontend && npm run build
```

## Automated Tests
```bash
# Backend unit + PostgreSQL integration & E2E tests
cd backend && npm test

# Frontend component tests
cd frontend && npm test
```
