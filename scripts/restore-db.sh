#!/usr/bin/env bash
set -euo pipefail

BACKUP_FILE="${1:?Usage: ./restore-db.sh <backup-file.dump>}"
# Prefer unpooled direct PostgreSQL URL (required for Neon pg_restore)
DB_URL="${DATABASE_URL_UNPOOLED:-${DATABASE_URL:-}}"
if [[ -z "$DB_URL" ]]; then
  echo "Error: DATABASE_URL_UNPOOLED or DATABASE_URL must be set"
  exit 1
fi

if [[ ! -f "$BACKUP_FILE" ]]; then
  echo "Error: Backup file not found: $BACKUP_FILE"
  exit 1
fi

echo "Restoring ${BACKUP_FILE} into target database..."
pg_restore --clean --if-exists --no-owner --no-privileges -d "$DB_URL" "$BACKUP_FILE"
echo "Database restore complete."
