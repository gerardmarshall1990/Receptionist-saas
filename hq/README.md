# Plus One HQ

Admin and closer app for Plus One Homes: filter the 43,789 scanned sites, split and assign territories, track every door,
generate offers and mailers, follow leads to funded deals, and download everything.

**Stack:** Next.js 16 (App Router, TypeScript) · Supabase (Postgres, Auth, Row Level Security, Storage, Realtime) ·
Leaflet + marker clustering · headless Chromium for PDFs · deployed on Vercel.

## What's where

| Area | Route | Notes |
|---|---|---|
| Map | `/map` | All sites as clustered canvas dots (Tier 1 green, Tier 2 blue, selected coral). Filters live in the URL. Hover card, side panel with timeline, notes, assign, do-not-knock, Generate offer. Bulk: lasso or current filter, then assign / status / mailer batch / CSV. |
| Territories | `/territories` | Auto-split an area's Tier 1 sites into N even territories (balanced k-means, concave hulls), draw or edit polygons, assign closers, progress per territory, closer GPS trails (map and list). |
| Dashboard | `/dashboard` | Campaign and this-week toggle, totals, leaderboard, funnel, overdue leads with one-click reassign, live feed. |
| Leads / Deals | `/leads`, `/deals`, `/deals/[id]` | Sortable, filterable, inline status and assignment. Deal stages, supplier, lender, fee, commission, paid flags, commission owed per closer. |
| Team / Settings | `/team`, `/settings` | Invite closers by email (magic link), deactivate, stats and history. Every settings value is editable, and every number recalculates from it. |
| Downloads | `/downloads` | Offer packs, A5 mailers (walking order, cover sheet per route), route sheets, and CSVs, built as background jobs. |
| Closer app | `/closer` | Installable PWA: today's route (nearest-neighbour walking order from GPS), door screen with plan, surpluses, outcomes, note and GPS, offline queue, My leads, My visits. |
| QR page | `/o/<site_id>` | Public, mobile-first offer page with a call-back form. It creates a lead for the territory's closer and shows on the map and dashboard straight away. |

## The numbers

- **Weekly repayment** = P·r / (1 − (1+r)^−n), with r = rate / 100 / 52, n = term_years × 52 and P = all-in cost (`lib/finance.ts`, unit-tested).
- **Weekly surplus** = median weekly rent − repayment. **Best option** = the higher surplus among the options that fit.
- **Paid down at years 5, 10, 20 and 30** = P − remaining balance.
- **All-in cost** = supplier price + site costs (+ crane cost when the site needs a crane) + **council development contribution** + **Watercare Infrastructure Growth Charge**.
  - Council contribution = DC per household unit equivalent (HUE) × HUE factor. DC per HUE: $20,400 normally, $49,000 in an Investment Priority Area. HUE factor: 0.6 up to 65 m², 0.8 above. Both flats are small units (3-bed 65 m² gross outside the walls, 6.0 × 10.8 m; 2-bed 55 m²), so the default is $12,240, or $29,400 in a priority area.
  - Watercare IGC: $29,348 for a unit over 65 m². The small-unit figure is blank until Watercare confirms it. While it's blank it's left out of the total, and page 3 of the offer lists it under "Not yet counted".
  - With the defaults in a normal area: 3-bed $200,000 + $45,000 + $12,240 = **$257,240**; 2-bed $160,000 + $30,000 + $12,240 = **$202,240**; crane +$4,000.
  - Every figure is in Settings. Change one and every map card, offer, mailer and closer screen recalculates.
- **Investment Priority Area** (`sites.ipa`, `ipa_area`, `ipa_source`) is tagged by `python -m gsf.grannyflat.combine` in `granny-site-finder`. Until the Contributions Policy 2025 funding-area boundaries are supplied (`contributions.ipa_file` in its config), the tag is **provisional**: it uses the council's Future Development Strategy joint priority areas for Mt Roskill, Tāmaki, Māngere, Drury, Red Hills and Westgate.
- **Rent:** the median weekly bond rent for 3- or 2-bedroom houses in the site's SA2, over the data period shown on each offer (e.g. Q4 2025 to Q3 2026). Thin areas are pooled with neighbouring SA2s, and the source line says so.

## Rules the app enforces

- Leads are keyed by address and parcel. Offers and mailers are addressed to "The Homeowner", never an owner name (LINZ licence terms).
- `activities` is append-only. Updates, deletes and truncates are blocked by triggers and revoked grants.
- Closers see and change only their own territory's sites, leads, visits and activities. Admins see everything. The public page can read one site's display fields and submit a lead, nothing else (`tests/db/permissions.test.ts`).
- Every offer and mailer page carries "Indicative estimates, subject to lender approval and site check." Page 4 makes no dollar claim about property value.

## Scripts

```bash
npm run dev            # local dev server
npm test               # unit tests: finance, territory split, routes, templates, CSV import
npm run test:db        # Row Level Security tests (needs a local Postgres on :5432)
npm run import:sites   # load ../granny-site-finder/output/auckland_tier1_tier2_deduped.csv + data/plans.jsonl.gz
npm run seed:demo      # demo campaign (3 demo closers, Henderson). --remove to take it out
```

Scripts read `hq/.env.local`. To refresh the site plans after a new scan, run `python ../hq/scripts/export_plans.py` from `granny-site-finder/`.

## Environment variables

| Name | Where | What |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel + `.env.local` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vercel + `.env.local` | Supabase anon (public) key |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel + `.env.local` | Server only: invites, background jobs, import. Never expose it to the browser |
| `NEXT_PUBLIC_SITE_URL` | Vercel + `.env.local` | e.g. `https://hq.example.co.nz`, used in QR codes and invite links |
| `JOB_SECRET` | Vercel | Any long random string; lets background jobs call themselves |
| `CHROMIUM_PATH` | `.env.local` only | Local Chrome/Chromium for PDFs (Vercel uses the bundled one) |

## Known gaps

- `design/` (the HQ and offer mock-ups) wasn't in the repo, so layouts follow the brief's colours, font and copy, and `public/brand/logo.svg` is a placeholder. Add the files and the screens can be matched exactly.
- Demo activities can't be deleted (append-only). `seed:demo -- --remove` clears everything else. To keep production history clean, seed the demo into a separate Supabase project.
