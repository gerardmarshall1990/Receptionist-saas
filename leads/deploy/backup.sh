#!/usr/bin/env bash
# Daily Postgres backup to Hetzner Object Storage (S3-compatible), 30-day retention.
# Run by deploy/leads-backup.timer as the admin user from leads/:  deploy/backup.sh
#
# Needs an rclone remote named `hos` (created once by deploy/README-server.md step 6; the keys live
# only in ~/.config/rclone/rclone.conf on the server, never in git) and BACKUP_BUCKET in deploy/.env.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . deploy/.env; set +a
: "${BACKUP_BUCKET:?set BACKUP_BUCKET in deploy/.env}"
COMPOSE=(docker compose -f deploy/docker-compose.yml --env-file deploy/.env)

stamp=$(date -u +%Y-%m-%dT%H%MZ)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# -Fc: compressed custom format (pg_restore can pick tables). Suppression/opt-outs are in here.
"${COMPOSE[@]}" exec -T db pg_dump -U leads -Fc frontdesk_leads > "$tmp/leads-$stamp.dump"
size=$(stat -c %s "$tmp/leads-$stamp.dump")
(( size > 100000 )) || { echo "backup suspiciously small ($size bytes): not uploaded"; exit 1; }
rclone copyto "$tmp/leads-$stamp.dump" "hos:$BACKUP_BUCKET/postgres/leads-$stamp.dump"
remote=$(rclone size --json "hos:$BACKUP_BUCKET/postgres/leads-$stamp.dump" | jq .bytes)
[[ $remote == "$size" ]] || { echo "uploaded size $remote != local $size"; exit 1; }
rclone delete --min-age 30d "hos:$BACKUP_BUCKET/postgres/"
echo "backup ok: leads-$stamp.dump ($((size / 1048576)) MB)"
