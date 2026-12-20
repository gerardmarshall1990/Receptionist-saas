#!/usr/bin/env bash
# Build the database from scratch on the server, then start the explorer and the 24/7 crawl loop.
#   deploy/rebuild.sh
#
# Uses the rules in config/ as committed, so the first list is already clean:
#   - compliance v7: pain evidence required (others go to the Tier C file), Quebec do_not_dial:language
#   - scoring v6: tier A needs voicemail text, hiring a receptionist or phone-only booking
# Open data only (Overture), $0. Idempotent: re-running reuses what is already built.
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f deploy/docker-compose.yml --env-file deploy/.env)
run() { "${COMPOSE[@]}" run --rm migrate "$@"; }

ALL=plumbing,hvac,electrical,roofing_restoration,dental,law_small,auto_repair,locksmith,towing,garage_door,pest_control,septic,chiropractic,veterinary

"${COMPOSE[@]}" build
"${COMPOSE[@]}" up -d db
"${COMPOSE[@]}" run --rm migrate db migrate

echo "== US: core + Tier 1 niches (every kept business)"
run universe extract --country US --categories "$ALL"
run universe build --country US --categories "$ALL"
run universe load --country US --categories "$ALL" --all
run experiment restore pilot1          # same frozen arms and outcomes as experiments/pilot1/

echo "== Canada: same niches, as batch 'ca' (never touches US rows)"
run universe extract --country CA --categories "$ALL"
run universe build --country CA --categories "$ALL"
run universe load --country CA --categories "$ALL" --add --batch ca --per-niche 1000000

run crawl enqueue --all                # every website, best first
"${COMPOSE[@]}" up -d explorer crawler
echo "Started. Follow the crawl:  docker compose -f deploy/docker-compose.yml logs -f crawler"
