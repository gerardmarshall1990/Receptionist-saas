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
- [x] 10a. Site import (`npm run import:sites`, checked against local Postgres: 43,789 sites, 13,317 Tier 1, 43,789 plans), demo seed, README
- [ ] 10b. Guided Supabase + Vercel setup (in progress with Gerard, one step at a time)

## Checks
- Unit tests: 35 passing (`npm test`): finance, territory split, walking route, map filters, site plan, offer/mailer templates, CSV import
- Database permission tests: 24 passing (`npm run test:db`)
- `tsc --noEmit` clean; `next build` succeeds

## Waiting on
- Demo seed and background jobs only run against a live Supabase project, so they get their first real run during setup.
- `design/` folder (hq + offer designs) is not in the repo yet. Brand colours, font and copy from the brief are used meanwhile.
