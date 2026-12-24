#!/usr/bin/env bash
# systemd entry point (alphacall-pipeline.service). Waits for Postgres, releases sites a killed
# crawl left 'running', then runs scripts/run_all.sh (rebuild, crawl, ...) which ends in run_max.sh.
# Idempotent: finished phases leave data/.phase-* and data/.max-* markers.
# Exit 3 = disk stop (data/.max-DISK-STOP): systemd does not restart it; the owner decides.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p data
echo "== pipeline start $(date -u +%FT%TZ) (boot $(uptime -s))"
until pg_isready -q; do sleep 2; done
uv run leads db migrate   # pending migrations (code and schema stay in step after a pull)
leads_db() { psql "$LEADS_DATABASE_URL" -qAtc "$1"; }
if [[ $(leads_db "select to_regclass('crawl_sites') is not null") == t ]]; then
  leads_db "update crawl_sites set status = 'pending', locked_by = null where status = 'running'"
fi
rm -f data/.refreshing data/.crawling-*
# Overture is read over HTTPS by DuckDB: the extension must be installed once per user.
uv run python -c "import duckdb; duckdb.connect().execute('install httpfs')"
exec scripts/run_all.sh
