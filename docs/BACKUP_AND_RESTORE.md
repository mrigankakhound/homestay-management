# Database Backup & Restore Guide

## Automated Backups
Use the provided scripts in `scripts/`:
- **Windows (PowerShell)**:
  ```powershell
  .\scripts\backup-db.ps1 -DbHost localhost -DbPort 5432 -DbUser postgres -DbName homestay_db
  ```
  Schedule via Windows Task Scheduler daily (e.g., 02:00 AM).
- **Linux / macOS (Cron)**:
  ```bash
  export DATABASE_URL="postgresql://user:pass@host:5432/homestay_db"
  ./scripts/backup-db.sh
  ```
  Example cron entry (`0 2 * * *`):
  ```cron
  0 2 * * * DATABASE_URL="postgresql://..." /opt/homestay/scripts/backup-db.sh >> /var/log/homestay-backup.log 2>&1
  ```
  Managed PostgreSQL providers (Render, RDS) also offer automated point-in-time recovery (PITR) and daily snapshots—keep both enabled in production.

## Restoration Procedure
1. Stop the backend API service to prevent writes during restore.
2. Verify the target database exists and `btree_gist` extension is available.
3. Run:
   ```bash
   export DATABASE_URL="postgresql://user:pass@host:5432/homestay_db"
   ./scripts/restore-db.sh ./backups/homestay_YYYYMMDD_HHMMSS.dump
   ```
   Or on Windows:
   ```powershell
   & "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe" -h localhost -U postgres -d homestay_db --clean --if-exists .\backups\homestay_db_YYYYMMDD_HHMMSS.dump
   ```
4. Run `npx prisma migrate status` inside `backend/` to confirm schema migration state matches.
5. Restart the backend service and verify `/api/v1/health`.
