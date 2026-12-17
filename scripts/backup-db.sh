#!/usr/bin/env bash
set -euo pipefail

# Prefer unpooled direct PostgreSQL URL (required for Neon pg_dump)
DB_URL="${DATABASE_URL_UNPOOLED:-${DATABASE_URL:-}}"
if [[ -z "$DB_URL" ]]; then
  echo "Error: DATABASE_URL_UNPOOLED or DATABASE_URL must be set"
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
OUT_FILE="${BACKUP_DIR}/homestay_${TIMESTAMP}.dump"

echo "Backing up PostgreSQL database to ${OUT_FILE}..."
pg_dump "$DB_URL" -F c -b -v -f "$OUT_FILE"

echo "Pruning backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -type f -name "*.dump" -mtime "+${RETENTION_DAYS}" -delete

echo "Backup complete: ${OUT_FILE}"
