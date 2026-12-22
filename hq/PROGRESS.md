# Plus One HQ — build checklist

- [x] 0. Project scaffold (Next.js App Router + TypeScript), site plan export (`scripts/export_plans.py` → `data/plans.jsonl.gz`)
- [x] 1. Database: migrations in `supabase/migrations/`, Row Level Security, RPCs; permission tests on local Postgres (23 passing)
- [x] 2. Finance maths (`lib/finance.ts`) + tests; territory split (`lib/territory.ts`) + tests
- [ ] 3. Admin map
- [ ] 4. Territories
- [ ] 5. Dashboard
- [ ] 6. Leads, deals, team, settings
- [ ] 7. Closer phone app (PWA, offline queue)
- [ ] 8. Offers, mailers, QR page
- [ ] 9. Downloads (PDF + CSV, background jobs)
- [ ] 10. Seed script, README, setup guide

## Waiting on
- `design/` folder (hq + offer designs) is not in the repo yet. Brand colours, font and copy from the brief are used meanwhile.
