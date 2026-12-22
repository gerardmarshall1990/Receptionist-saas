# Plus One HQ — build checklist

- [x] 0. Project scaffold (Next.js App Router + TypeScript), site plan export (`scripts/export_plans.py` → `data/plans.jsonl.gz`)
- [x] 1. Database: migrations in `supabase/migrations/`, Row Level Security, RPCs; permission tests on local Postgres (24 passing)
- [x] 2. Finance maths (`lib/finance.ts`) + tests; territory split (`lib/territory.ts`) + tests
- [x] 3. Admin map
- [x] 4. Territories
- [x] 5. Dashboard
- [x] 6. Leads, deals, team, settings
- [x] 7. Closer phone app (PWA, offline queue)
- [x] 8. Offers, mailers, QR page
- [x] 9. Downloads (PDF + CSV, background jobs)
- [ ] 10. Seed script, README, setup guide

## Waiting on
- `design/` folder (hq + offer designs) is not in the repo yet. Brand colours, font and copy from the brief are used meanwhile.
