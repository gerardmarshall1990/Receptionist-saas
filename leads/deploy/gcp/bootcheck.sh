#!/usr/bin/env bash
# Run 5 min after boot by alphacall-bootcheck.service: appends state and a PASS/FAIL verdict to data/boot-check.log.
cd "$(dirname "$0")/../.."
sleep "${BOOTCHECK_DELAY:-300}"
{
  echo "== boot $(uptime -s), checked $(date -u +%FT%TZ)"
  act=$(systemctl is-active alphacall-db alphacall-pipeline alphacall-explorer | paste -sd' ')
  echo "services (db pipeline explorer): $act"
  docker ps --format '{{.Names}} {{.Status}} {{.Ports}}'
  workers=$(pgrep -fc 'leads crawl run' || true)
  echo "crawl processes: $workers"
  psql -Atc "select status, count(*) from crawl_sites group by 1 order by 1" | paste -sd' '
  ui=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8765/)
  echo "explorer http: $ui"
  if [[ $act == "active active active" ]] && (( workers > 0 )) && [[ $ui =~ ^(200|401)$ ]]; then
    echo "VERDICT: PASS"
  else
    echo "VERDICT: FAIL"
  fi
} >> data/boot-check.log 2>&1
