#!/usr/bin/env bash
# One command after the workspace restarts:   leads/scripts/resume.sh
# Starts Postgres if it stopped, releases sites that were mid-crawl, and (re)starts scripts/run_all.sh
# in the background unless it is already running. Progress: tail -f leads/data/run.log
set -euo pipefail
cd "$(dirname "$0")/.."
export LEADS_DATABASE_URL="${LEADS_DATABASE_URL:-postgresql://leads:leads@localhost:5432/frontdesk_leads}"
mkdir -p data
if ! pg_isready -q; then
  pg_ctlcluster 16 main start 2>/dev/null || sudo pg_ctlcluster 16 main start
  until pg_isready -q; do sleep 1; done
fi
if pgrep -f "scripts/run_(all|max).sh" >/dev/null; then
  echo "already running: tail -f $(pwd)/data/run.log"
  exit 0
fi
pkill -f "leads crawl run" 2>/dev/null || true
psql "$LEADS_DATABASE_URL" -qAtc "update crawl_sites set status = 'pending', locked_by = null where status = 'running'" || true
rm -f data/.refreshing data/.crawling-*
uv run python -c "import duckdb; duckdb.connect().execute('install httpfs')" >/dev/null 2>&1 || true
nohup scripts/run_all.sh >> data/run.log 2>&1 &
echo "started (pid $!). Phases done: $(ls data/.phase-* 2>/dev/null | sed 's#.*/.phase-##' | tr '\n' ' ')"
echo "progress: tail -f $(pwd)/data/run.log"
