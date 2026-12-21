#!/usr/bin/env bash
# Daily Drive refresh (alphacall-drive.timer): newest export -> CSV slices (scripts/drive_slices.py)
# -> "AlphaCall Leads (VM)/<YYYY-MM-DD>/<country>/Band N/<niche>.csv" + totals.json.
# Upload only: never deletes, never replaces (--ignore-existing). The owner clears old folders.
# Needs the rclone remote `gdrive` (scope drive.file: it sees only files it created itself).
set -euo pipefail
cd "$(dirname "$0")/../.."
REMOTE="${DRIVE_REMOTE:-gdrive}"
FOLDER="${DRIVE_FOLDER:-AlphaCall Leads (VM)}"
if ! rclone listremotes | grep -qx "$REMOTE:"; then
  echo "drive: rclone remote '$REMOTE' not set up yet; skipped"; exit 0
fi
ls data/exports/*/leads.parquet >/dev/null 2>&1 || { echo "drive: no export yet; skipped"; exit 0; }
uv run python scripts/drive_slices.py
day=$(date -u +%F)
src=data/drive
for d in "$src"/*/band-*; do
  [[ -d $d ]] || continue
  c=$(basename "$(dirname "$d")"); b=${d##*band-}
  rclone copy --ignore-existing "$d" "$REMOTE:$FOLDER/$day/$c/Band $b"
done
rclone copy --ignore-existing "$src/totals.json" "$REMOTE:$FOLDER/$day"
echo "drive ok: $day ($(jq -c .by_country_band "$src/totals.json"))"
