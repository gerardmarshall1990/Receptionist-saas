#!/usr/bin/env bash
# Build the database from scratch on the server, then start the explorer and the 24/7 crawl loop.
#   deploy/rebuild.sh
#
# Uses the rules in config/ as committed, so the first list is already clean:
#   - compliance v7: pain evidence required (weak-signal leads go to the band 2 test-arm file), Quebec do_not_dial:language
#   - scoring v6: tier A needs voicemail text, hiring a receptionist or phone-only booking
# Open data only (Overture), $0. Idempotent: re-running reuses what is already built.
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f deploy/docker-compose.yml --env-file deploy/.env)
# 8 GB PC: LOWMEM=1 deploy/rebuild.sh adds the low-memory overrides (2 workers, serial refresh, ...).
[[ ${LOWMEM:-0} == 1 ]] && COMPOSE+=(-f deploy/docker-compose.pc-8gb.yml)
run() { "${COMPOSE[@]}" run --rm migrate "$@"; }

ALL=plumbing,hvac,electrical,roofing_restoration,dental,law_small,auto_repair,locksmith,towing,garage_door,pest_control,septic,chiropractic,veterinary

"${COMPOSE[@]}" build
"${COMPOSE[@]}" up -d db
"${COMPOSE[@]}" run --rm migrate db migrate

echo "== US: core + Tier 1 niches (every kept business)"
if [[ ${LOWMEM:-0} == 1 ]]; then
  # 8 GB PCs: build one niche at a time (all at once needs several GB). Rows are added without
  # touching the others; a business listed under two niches is skipped the second time.
  for c in ${ALL//,/ }; do
    run universe extract --country US --categories "$c"
    run universe build --country US --categories "$c"
    run universe load --country US --categories "$c" --add --batch us --per-niche 10000000
  done
else
  run universe extract --country US --categories "$ALL"
  run universe build --country US --categories "$ALL"
  run universe load --country US --categories "$ALL" --all
fi
run experiment restore pilot1          # same frozen arms and outcomes as experiments/pilot1/

echo "== Canada: same niches, as batch 'ca' (never touches US rows)"
run universe extract --country CA --categories "$ALL"
run universe build --country CA --categories "$ALL"
run universe load --country CA --categories "$ALL" --add --batch ca --per-niche 1000000

run crawl enqueue --all                # every website, best first
"${COMPOSE[@]}" up -d explorer crawler
echo "Started. Follow the crawl:  docker compose -f deploy/docker-compose.yml logs -f crawler"
