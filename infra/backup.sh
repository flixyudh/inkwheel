#!/bin/sh
# Dumps the database every BACKUP_EVERY_HOURS hours, encrypts it with BACKUP_PASSPHRASE (AES-256),
# writes it to /backups and deletes dumps older than BACKUP_KEEP_DAYS days.
# Copy /backups to storage in a second region (for example with rclone) as the Privacy spec asks.
set -eu
: "${POSTGRES_HOST:?}" "${POSTGRES_USER:?}" "${POSTGRES_DB:?}" "${POSTGRES_PASSWORD:?}" "${BACKUP_PASSPHRASE:?}"
# pg_dump reads the PG* names; take them from the POSTGRES_* values in .env.
export PGHOST="$POSTGRES_HOST" PGPORT="${POSTGRES_PORT:-5432}" PGUSER="$POSTGRES_USER" PGDATABASE="$POSTGRES_DB" PGPASSWORD="$POSTGRES_PASSWORD"
EVERY="${BACKUP_EVERY_HOURS:-24}"
KEEP="${BACKUP_KEEP_DAYS:-30}"
mkdir -p /backups
while true; do
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  out="/backups/inkwheel-${stamp}.dump.enc"
  if pg_dump --format=custom --no-owner | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "${out}.part"; then
    mv "${out}.part" "${out}"
    echo "backup written: ${out}"
  else
    echo "backup FAILED at ${stamp}" >&2
    rm -f "${out}.part"
  fi
  find /backups -name 'inkwheel-*.dump.enc' -mtime "+${KEEP}" -delete
  sleep $((EVERY * 3600))
done
