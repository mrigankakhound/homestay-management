# Production Deployment Guide

## 1. Managed PostgreSQL Setup (Neon / Render / RDS)
1. Provision a PostgreSQL 15+ database instance (Neon PostgreSQL 18 supported).
2. Ensure the database user has privileges to create extensions (`btree_gist` is enabled automatically by the initial Prisma migration).
3. For **Neon PostgreSQL**, configure BOTH connection strings:
   - `DATABASE_URL`: Pooled `-pooler` URL with `?sslmode=require&pgbouncer=true&connect_timeout=15` (used by Prisma Client at runtime).
   - `DATABASE_URL_UNPOOLED`: Direct non-pooler URL with `?sslmode=require&connect_timeout=15` (used by Prisma Migrate `directUrl` and `pg_dump`/`pg_restore`).
4. Note on Neon Free Tier (auto-suspend): `OUTBOX_RECONCILE_INTERVAL_MS` defaults to `60000` (60s) when `NOTIFICATION_WORKER_ENABLED=true`. Increase it (e.g. `300000` or `600000`) if you want Neon compute to suspend between requests, or use an always-on compute tier.

## 2. Backend Deployment on Render
1. Create a new **Web Service** pointing to this repository with **Root Directory** set to `backend`.
2. **Build Command**:
   ```bash
   npm install && npx prisma generate && npm run build
   ```
3. **Start Command**:
   ```bash
   npx prisma migrate deploy && npm start
   ```
4. **Environment Variables** on Render:
   - `NODE_ENV=production`
   - `PORT=4000` (or Render's injected `PORT`)
   - `DATABASE_URL=<managed-postgres-url>`
   - `JWT_ACCESS_SECRET=<64-char-random-secret>`
   - `JWT_REFRESH_SECRET=<64-char-random-secret>`
   - `JWT_ACCESS_EXPIRES_IN=15m`
   - `JWT_REFRESH_EXPIRES_DAYS=7`
   - `COOKIE_SECURE=true`
   - `COOKIE_SAME_SITE=none` (required when frontend and backend are on different domains, e.g. Vercel + Render)
   - `CORS_ORIGINS=https://your-frontend.vercel.app`
   - `APP_URL=https://your-frontend.vercel.app`
   - `API_URL=https://your-backend.onrender.com`
5. Verify `/api/v1/health` returns `{"success":true,"status":"ok"}`.

## 3. Initial Production Admin Setup
After the first migration succeeds, seed roles, permissions, default property, and the initial Admin user:
```bash
cd backend
npx prisma db seed
```
Then log in with `admin@homestay.local` / `Admin@12345`, immediately change the password from the topbar **Password** dialog, and deactivate or update the sample receptionist/accountant accounts in **Settings -> Staff Users**.

## 4. Frontend Deployment on Vercel
1. Import the repository into Vercel and set **Root Directory** to `frontend`.
2. **Framework Preset**: Vite
3. **Build Command**: `npm run build`
4. **Output Directory**: `dist`
5. **Environment Variable**:
   - `VITE_API_BASE_URL=https://your-backend.onrender.com/api/v1`
6. Add a `vercel.json` rewrite inside `frontend/` if deploying SPA routes so browser refreshes on `/bookings`, `/stays`, etc. serve `index.html`.
