#!/usr/bin/env bash
# Daily: import every new AlphaCall CSV in data/inbox/alphacall/, then move it to done/.
#   scripts/import_outcomes.sh      (cron/systemd timer on a server; run by hand here)
set -euo pipefail
cd "$(dirname "$0")/.."
LEADS="${LEADS_CMD:-uv run leads}"
inbox="${LEADS_DATA_DIR:-data}/inbox/alphacall"
mkdir -p "$inbox/done"
shopt -s nullglob
for f in "$inbox"/*.csv; do
  echo "== $(basename "$f")"
  $LEADS outcomes import-dialer "$f" --source alphacall && mv "$f" "$inbox/done/"
done
