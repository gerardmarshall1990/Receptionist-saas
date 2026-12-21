#!/usr/bin/env bash
# Daily Postgres dump on the VM, 7 days kept (alphacall-backup.timer). Holds the suppression list:
# never copy it into git. Restore: pg_restore -d <url> --clean --if-exists <file>
set -euo pipefail
DIR="${BACKUP_DIR:-$HOME/alphacall-backups}"
mkdir -p "$DIR" && chmod 700 "$DIR"
f="$DIR/leads-$(date -u +%Y-%m-%dT%H%MZ).dump"
docker exec leads-db pg_dump -U leads -Fc frontdesk_leads > "$f.part"
size=$(stat -c %s "$f.part")
(( size > 100000 )) || { echo "backup suspiciously small ($size bytes)"; rm -f "$f.part"; exit 1; }
pg_restore --list "$f.part" > /dev/null   # the archive is readable
mv "$f.part" "$f" && chmod 600 "$f"
find "$DIR" -name 'leads-*.dump' -mtime +6 -delete
echo "backup ok: $f ($((size / 1048576)) MB); kept: $(ls "$DIR" | wc -l)"
