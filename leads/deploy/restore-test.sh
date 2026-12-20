#!/usr/bin/env bash
# Restore test: download the newest backup, restore it into a throwaway database next to the live one,
# compare row counts of the tables that must never be lost, then drop the copy. Prints PASS or FAIL.
#   deploy/restore-test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . deploy/.env; set +a
COMPOSE=(docker compose -f deploy/docker-compose.yml --env-file deploy/.env)
psql_db() { "${COMPOSE[@]}" exec -T db psql -U leads -d "$1" -Atc "$2"; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"; psql_db postgres "drop database if exists restore_test" >/dev/null || true' EXIT
if [[ -n ${BACKUP_DIR:-} ]]; then
  latest=$(ls "$BACKUP_DIR" 2>/dev/null | grep '^leads-.*\.dump$' | sort | tail -1 || true)
  [[ -n $latest ]] || { echo "FAIL: no backup found in $BACKUP_DIR"; exit 1; }
  cp "$BACKUP_DIR/$latest" "$tmp/latest.dump"
else
  latest=$(rclone lsf "hos:$BACKUP_BUCKET/postgres/" | sort | tail -1)
  [[ -n $latest ]] || { echo "FAIL: no backup found in $BACKUP_BUCKET/postgres/"; exit 1; }
  rclone copyto "hos:$BACKUP_BUCKET/postgres/$latest" "$tmp/latest.dump"
fi
psql_db postgres "drop database if exists restore_test" >/dev/null
psql_db postgres "create database restore_test" >/dev/null
"${COMPOSE[@]}" exec -T db pg_restore -U leads -d restore_test --no-owner < "$tmp/latest.dump"

ok=1
for t in suppression experiment_assignments outcomes exports businesses; do
  live=$(psql_db frontdesk_leads "select count(*) from $t")
  restored=$(psql_db restore_test "select count(*) from $t")
  echo "$t: live=$live restored=$restored"
  # Small tables must match exactly; businesses may have grown since the dump was taken.
  if [[ $t == businesses ]]; then (( restored > 0 )) || ok=0; else [[ $live == "$restored" ]] || ok=0; fi
done
(( ok )) && echo "PASS: $latest restores" || { echo "FAIL: $latest"; exit 1; }
