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
| Closer app | `/closer` | Installable PWA: today's route (saved daily: carried over, re-knocks, new; see below), door screen with plan, surpluses, outcomes, note and GPS, offline queue, My leads, My visits. |
| QR page | `/o/<site_id>` | Public, mobile-first offer page with a call-back form. It creates a lead for the territory's closer and shows on the map and dashboard straight away. |

## The numbers

- **Weekly repayment** = P·r / (1 − (1+r)^−n), with r = rate / 100 / 52, n = term_years × 52 and P = all-in cost (`lib/finance.ts`, unit-tested).
- **Weekly surplus** = median weekly rent − repayment. **Best option** = the higher surplus among the options that fit.
- **Paid down at years 5, 10, 20 and 30** = P − remaining balance.
- **All-in cost** = supplier price + site costs (+ crane cost when the site needs a crane) + **PIM fee** + **council development contribution** + **Watercare Infrastructure Growth Charge**. Every line always has a value: nothing is left out or marked "not yet counted".
  - Council contribution = DC per household unit equivalent (HUE) × HUE factor. DC per HUE: $20,400 normally, $49,000 in an Investment Priority Area. HUE factor: 0.6 up to 65 m², 0.8 above. Both flats are small units (3-bed 65 m² gross outside the walls, 6.0 × 10.8 m; 2-bed 55 m²), so $12,240, or $29,400 in a priority area.
  - Watercare IGC 2026/27 (metropolitan, water + wastewater): $19,565.64 up to 65 m² (two-thirds of the larger-unit charge), $29,348.46 above. A site connecting to only water or only wastewater (`sites.watercare_services`) pays the single-service share (default half).
  - PIM fee: $537.
  - With the defaults in a normal area: 3-bed $200,000 + $45,000 + $537 + $12,240 + $19,565.64 = **$277,342.64**; 2-bed $160,000 + $30,000 + $537 + $12,240 + $19,565.64 = **$222,342.64**; crane +$4,000.
- **Rent** = the SA2 bond median for houses with the same bedrooms × the **granny flat rent factor** (default 100%).
- **Left after repayments** = rent − weekly repayment. **Typical running costs** = extra rates ($20/wk) + insurance ($25/wk) + maintenance ($12/wk, new build under warranty) + letting fee (default 0%: self-managed) + vacancy (2 weeks of rent a year). Page 3 adds "Using a property manager? Add about $X/wk" at the property-manager fee in Settings (9.2% of rent, 8% + GST). **Left after running costs** = left after repayments − running costs. Monthly figures = weekly × 52 / 12, rounded to $10.
- The **best option** is the one leaving more after running costs (ties: more after repayments).
- **Deal score** (0-100) = weighted mix of left after running costs, no crane, outside a priority area, site size and rent confidence (bonds behind the median). Weights and ranges are in Settings.
- Every figure is in Settings. Change one and every map card, offer, mailer, QR page and closer screen recalculates.
- The "how we're paid / not financial advice" wording belongs in the customer agreement, not the offer: HQ generates it as a PDF (`/api/agreement`, Settings and the site panel); see `docs/customer-agreement.md`.
- Company details (legal name, company number, NZBN, GST number, email, phone, website, postal address) are in Settings. The footer line "Name · Company no. … · website · phone" is on every offer page, both mailer sides, the QR page and route sheets; the agreement lists every filled-in detail. Blank fields are left out everywhere. CSV exports stay data-only.
- **Investment Priority Area** (`sites.ipa`, `ipa_area`, `ipa_source`) is tagged by `python -m gsf.grannyflat.combine` in `granny-site-finder`. Until the Contributions Policy 2025 funding-area boundaries are supplied (`contributions.ipa_file` in its config), the tag is **provisional**: it uses the council's Future Development Strategy joint priority areas for Mt Roskill, Tāmaki, Māngere, Drury, Red Hills and Westgate.
- **Rent:** the median weekly bond rent for 3- or 2-bedroom houses in the site's SA2, over the data period shown on each offer (e.g. Q4 2025 to Q3 2026). Thin areas are pooled with neighbouring SA2s, and the source line says so.

## Rules the app enforces

- Leads are keyed by address and parcel. Offers and mailers are addressed to "The Homeowner", never an owner name (LINZ licence terms).
- `activities` is append-only. Updates, deletes and truncates are blocked by triggers and revoked grants.
- Closers see and change only their own territory's sites, leads, visits and activities. Admins see everything. The public page can read one site's display fields and submit a lead, nothing else (`tests/db/permissions.test.ts`).
- Every offer and mailer page carries "Indicative estimates, subject to lender approval and site check." Page 4 makes no dollar claim about property value.

## Map, list and filters
The Map page has a Map/List toggle; the same filters drive both, and everything (filters, `view`, `sort`, `cols`, `heat`, `site`) lives in the address bar, so a link reproduces the screen. The list shows every qualifying site with sortable columns (shift-click a header to add a second sort key), a column chooser, row checkboxes that feed Bulk action, and "Export CSV", which exports every filtered row with exactly the visible columns in the current sort. Net = left after running costs per week, for the site's best option. Filters: area, suburb, street, tier, best option, fits 3-/2-bed, crane, priority area, net / site m² / rent / all-in cost ranges, status, closer (assigned or via territory), territory, lead source, last-activity dates, never knocked, do-not-knock and tags; "Clear all" resets them. The summary bar shows sites, Tier 1/Tier 2, average and median net, knocked % (sites with any door contact recorded by a closer, i.e. anything but a flyer drop or admin note), leads, visits and signed. "Surplus heatmap" colours sites by net weekly surplus (bands from the deal-score net range in Settings). Tick 2–3 sites and press Compare to see them side by side. "Save view" stores the current screen as a named view (admins can share it with the team); saved views are in the sidebar, with Copy link, Rename and Delete.

## Search
Press "/" anywhere (or tap the box in the closer app). Type 2+ characters: addresses match with typos, abbreviations (St, Ave, Rd, Mt…) and unit numbers (2/14, Unit 2 14). Results: up to 8 sites (tier, status, closer); streets ("Gardner Avenue, New Lynn: 7 sites (5 Tier 1, 2 Tier 2)") and suburbs with their top 5 sites by deal score and buttons to open them in list view (sorted by net surplus) or on the map; leads by name or phone (closers: their own). If an address isn't on the list, search looks it up in the full scan (~441k parcels, `scanned_sites`) and says why in plain words ("Fail: slope too steep", "Review: possible second dwelling", "Not scanned: rural zone"). Admins can put a review/fail site on the list as Tier 1 or Tier 2 with a required note; it's logged in the site's history as an override and the site then gets costs and an offer (no site plan is drawn). Arrow keys + Enter pick, Esc closes; your last 10 searches are remembered on the server. South's scan rows are from the earlier 70 m² run; every South site that qualifies at 65 m² is in `sites`, which is searched first. Load the full scan with `npm run import:scanned -- --ref <project-ref>` (needs SUPABASE_ACCESS_TOKEN).

## Team features
- Follow-ups: tasks with a due date and time on a site or a lead, assigned to a closer. Add or edit them from the site panel, a lead (Leads → "Notes · follow-ups") or the door screen. Closers see "Today" on their phone (due today + overdue; tick to complete, works offline). Admins see overdue follow-ups on the dashboard.
- Visits calendar: /calendar (admin, all closers, closer filter) and Visits → Day/Week in the closer app; times are New Zealand time; click a visit to open the site.
- Tags on sites ("dog", "elderly owner", "landlord pack left"): site panel and door screen. Stored lower-case, no duplicates, max 20 tags of 40 characters; every change is logged in the site's activity.
- Closer list view: Route/List toggle in the closer app. Sorts: Nearest good deals (distance rank + deal score rank, equal weight), Nearest, Best deal. Day routes and printed route sheets pick the best deals by deal score, then walk them nearest-first.
- Duplicate leads: a new lead (QR page, door, admin) matching an OPEN lead on the same site or the same phone number (NZ formats normalised: +64 / 0064 / 0, spaces, dashes) is merged into it: its details are appended to the open lead's notes, the merge is logged in activity, and the lead's closer gets an in-app notification and a follow-up due now (admins if there's no closer).

## Closer routes, performance and morning briefings
- **Today's route** is built on the server once per closer per NZ day (on first open of the closer app, or by the morning job) and saved (`routes`, `route_stops`; `lib/routePlan.ts`, `lib/routeServer.ts`). Order: (1) **carried over**: the previous route's stops the closer didn't visit, in their original walking order, while still knockable and nobody has recorded a door outcome there since; (2) **re-knocks** that are due; (3) **new** sites (new / flyer delivered) by deal score, or by the campaign's sort when the closer's territories belong to one campaign built with a sort. Up to the closer's route size; re-knocks and new stops are walked nearest-first from the last carried stop. Every stop shows why it's there ("Carried over from Tue 29 Dec", "Re-knock: no answer, try 2 of 3", "New · deal score 74") and the closer sees "18 carried over from yesterday · 4 re-knocks · 28 new". "Re-plan from here" only reorders the stops on that phone. Offline with nothing saved, the app falls back to a local route.
- **Re-knocks** (Settings): no answer after 3 days, at most 3 knocks in total (first included; no-answers counted since the last other door outcome); not now after 6 months (calendar months); renting / landlord pack after 30 days. Due dates are NZ calendar days. Never: not interested, no hawkers, do-not-knock. A re-knock goes to the closer who recorded the outcome if they're active and can still see the site, else to the site's current closer.
- **Visited / doors completed**: any door outcome (anything but a flyer drop or admin note) the closer records on a site that NZ day; "doors completed" counts each site once a day.
- **Route size**: Settings default (50), or per closer on the Team page (Default / Set / Auto). Auto = average doors completed a day over the closer's last 7 working days (days with at least one door outcome; days off don't count) + 20%, rounded, kept within 30–80; no history yet = the default. The Team page and dashboard show each closer's average doors a day.
- **Performance** (dashboard → Routes): route completion = stops visited ÷ stops on the route, for yesterday and the last 7 days. A route day counts once the closer records a door that day (a route with no doors at all shows "no doors" and is left out). Flag: under 50% on 3 counted route days in a row. All thresholds in Settings.
- **Morning briefings**: Supabase pg_cron calls `/api/cron/briefings` every 15 minutes with a shared secret (Vault `hq_cron_secret` = Vercel `CRON_SECRET`). On a working day (Settings, default Mon–Fri) at or after the send time (default 07:00 NZ, DST-safe) it builds every active closer's route, then emails each closer (route stops, carried/re-knock/new counts, first address, follow-ups due, visits booked, link to `/closer`) and each admin (knocks, leads, visits and signings by closer since the previous briefing day, so Monday covers Friday–Sunday, plus overdue leads). On/off per person on the Team page; at most one email per person per day (`briefings` log, `claim_briefing()`). Email goes through the Resend REST API. **Preview mode** (the default): unless `BRIEFINGS_LIVE=1`, `RESEND_API_KEY` and `EMAIL_FROM` are all set, nothing is sent and every email is saved; Settings → Morning briefings shows the last day's emails and "Generate today's previews now".

## Messages, offers, reasons and cooling-off
- **Speed to lead**: a new lead (QR page, door screen, admin) is texted and emailed to its closer within a minute: name, address, phone, best time and a link to the lead (closers: `/closer/leads#id`, admins: `/leads#id`). No active closer = every active admin. A lead reassigned later alerts the new closer. A duplicate merged into an open lead isn't a new lead (no alert). Closers' mobiles are on the Team page; no mobile = the text is logged as skipped with that reason. **AlphaCall**: Settings → Messages → webhook URL (blank = off); each QR lead is POSTed straight away as JSON `{lead_id, name, phone, address, best_time, source, created_at, link}` with header `x-webhook-secret` when `ALPHACALL_WEBHOOK_SECRET` is set.
- **Visit confirmations**: booking a visit texts the homeowner if their lead has a NZ mobile (02x) and emails them if it has an email address, never otherwise: date and time (NZ), closer's first name and mobile, and the sender (company name + contact from Settings → Company details, added automatically if a template leaves `{sender}` out). A reminder goes `visit_reminder_hours` (24) before; a visit booked closer than that gets none (logged as skipped). Moving a visit cancels the queued messages and sends a new confirmation; an outcome cancels the reminder; deleting the visit cancels everything queued.
- **Send my offer**: door screen and the map's site panel. Text and/or email (prefilled from the site's open lead), required tick "Homeowner agreed to receive this". Sends the QR page link (`/o/<site>`) and a signed PDF link (`/api/public/offer/<token>`, HMAC, expires after `offer_link_days`, 30). The send and the tick are logged in the site's activity as a note (so the site's status doesn't change). Pressing Send twice sends once.
- **How it's sent** (`lib/providers.ts`, `lib/messagesServer.ts`, migration 22): triggers on leads and visits put one row per message in `messages` (unique event key per event + channel + recipient) and poke `/api/notify/run` through pg_net; pg_cron also calls it every minute (retries: 3 attempts; reminders when due). Texts: **ClickSend** REST (`POST https://rest.clicksend.com/v3/sms/send`). Texts to homeowners start with the company name (carrier rule) and end with the sender line; send them in the daytime only (they follow bookings and door visits, so they do). Emails: **Resend** (same as the briefings). **Preview mode** by default: unless `MESSAGES_LIVE=1` and that channel's keys are set, nothing is sent and every message is rendered and kept as a preview. Settings → Messages log shows every message with its text, recipient, status (preview / queued / sent / failed / skipped / cancelled) and the reason. Templates are in Settings → Messages (blank = that message off). In live mode a homeowner message fails rather than go out without a contact phone, email or website in Company details.
- **Not interested: why**: picking Not interested on the door screen asks for a reason (price, no space, renting, timing, partner said no, other + note), stored on the activity (`activities.reason`) and carried by the offline queue. Dashboard → "Not interested: why": counts by reason × suburb or × closer for 7 / 30 / 90 days / 12 months.
- **Navigate**: each stop on Today's route and the door screen have Navigate: Apple Maps on iPhone/iPad, Google Maps elsewhere, walking directions to the site's coordinates.
- **Cooling-off**: a deal's `cooling_off_until` = the 5th NZ working day after the signing day (Settings `cooling_off_working_days`; weekends and public holidays observed in Auckland don't count: national holidays with Mondayisation, Matariki per the Act's schedule, Auckland Anniversary Day; `lib/holidays.ts` and the `public_holidays` table, seeded 2025–2032 by `npx tsx scripts/holidays-sql.ts 2025 2032`). Deals show "Cooling-off until <date>"; until that day ends the database refuses any move out of Signed except Cancelled, and the date can't be edited. Extend `public_holidays` before 2033.

## Map status and knock checks
- **Distance from house** (migration 21, `lib/knock.ts`): every activity saved with a GPS position gets `distance_m` on insert (a database trigger; whatever the phone sends in that column is ignored): metres from the phone to the nearest edge of the site's main house outline (0 inside it), or to the site point when a site has no outline (`distance_ref` = `house` / `site`; the UI says "from house" or "from site point"). Offline saves are measured from the position the phone recorded. Outlines are in `site_houses` (WGS84), built from each plan's `main_house` by `scripts/house_refs.py`; all 43,819 sites have one.
- **Flags**: red over 300 m; amber over 75 m or GPS accuracy worse than 100 m; otherwise OK; no position = "No GPS". The three numbers are in Settings → Knock checks. Only the distance and accuracy are stored: the flag is worked out from the current Settings wherever it's shown (SQL `knock_flag()` and `knockFlag()` are the same rule), so changing a line re-checks past knocks too, and every flag shows the numbers behind it ("180 m from the house is over the 75 m amber line; GPS accuracy ±8 m").
- **Where it shows**: hover card status line ("Knocked · Aroha · 14 Jan 4:12pm · Not now · 12 m from house ✓", or "Not visited yet"; NZ time), site activity timeline, closer trails (flagged stops get an amber / red ring and the reason), the closer's Team page, the activity CSV (`distance_m`, `distance_ref`, `knock_check`), and Dashboard → Suspicious knocks: per closer over the last 7 days (rolling, by the time the knock was recorded): knocks, OK, amber, red, no GPS, and flagged = amber + red as a % of knocks with GPS; click a closer for each flagged knock. Knocks = every closer activity except admin notes and overrides (flyer drops included).
- **Colour by: Tier / Status** on the map. Status colours each dot by the site's latest outcome (the same status the Status filter uses; a flyer drop never hides a door outcome): not visited, flyer delivered, no answer, spoke, not now, renting · landlord pack, lead, visit booked, signed, not interested / no hawkers. The legend shows how many shown sites are in each; clusters become a pie of their outcomes. The surplus heatmap replaces either while it's on.
- **List**: Last visited (NZ time), Visited by, Last outcome, Distance from house (with its flag), sortable and exported in the CSV; filters (More filters → Last visit): visited by, last outcome (or not visited), knock check (OK / amber / red / no GPS), distance range, last-visited dates (NZ days). "Last visit" = the latest closer activity other than an admin note or override; a flyer drop never replaces a door outcome. It comes with the map payload (`map_points()` index 27, from `site_points.visit_*`, kept by a trigger on activities).

## Scripts

```bash
npm run dev            # local dev server
npm test               # unit tests: finance, territory split, routes, templates, CSV import
npm run test:db        # Row Level Security tests (needs a local Postgres on :5432)
npm run import:sites   # load ../granny-site-finder/output/auckland_tier1_tier2_deduped.csv + data/plans.jsonl.gz
npm run seed:demo      # demo campaign (3 demo closers, Henderson). --remove to take it out
```

Scripts read `hq/.env.local`. To refresh the site plans after a new scan, run `python ../hq/scripts/export_plans.py` from `granny-site-finder/`.
After loading new sites, record why each Tier 2 site isn't Tier 1: `SUPABASE_ACCESS_TOKEN=... python3 scripts/why_tier2.py
--ref <project-ref>` from `hq/` (`--dry-run` prints the counts). It reads the scan's figures and `presets.tier1` from
granny-site-finder, so the thresholds are the scanner's own.
After loading new plans, add the named street frontages (used to label every street a corner section fronts):
`SUPABASE_ACCESS_TOKEN=... python3 scripts/road_frontages.py --ref <project-ref>` from `hq/` (LINZ "NZ Addresses: Road
Sections" via the LINZ query API, needs the LINZ key; responses cached in `granny-site-finder/data/linz_roads/`).
Pedestrian accessways and walkways are not counted as frontages. Plans without road data fall back to inferring the
street side.
After loading new plans or sites, refresh the house outlines used by knock checks:
`SUPABASE_ACCESS_TOKEN=... python3 scripts/house_refs.py --ref <project-ref>` from `hq/` (`--dry-run` prints the counts).

## Environment variables

| Name | Where | What |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel + `.env.local` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vercel + `.env.local` | Supabase anon (public) key |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel + `.env.local` | Server only: invites, background jobs, import. Never expose it to the browser |
| `NEXT_PUBLIC_SITE_URL` | Vercel + `.env.local` | e.g. `https://hq.example.co.nz`, used in QR codes and invite links |
| `JOB_SECRET` | Vercel | Any long random string; lets background jobs call themselves |
| `CRON_SECRET` | Vercel (+ Supabase Vault `hq_cron_secret`, same value) | Shared secret pg_cron / pg_net send to `/api/cron/briefings` and `/api/notify/run` |
| `RESEND_API_KEY` | Vercel | Resend API key for the morning briefings and messages |
| `EMAIL_FROM` | Vercel | Sender, e.g. `Plus One HQ <hq@yourdomain.co.nz>` (a domain verified in Resend) |
| `BRIEFINGS_LIVE` | Vercel | `1` to actually send briefings; anything else = preview only |
| `MESSAGES_LIVE` | Vercel | `1` to actually send lead alerts, visit confirmations/reminders, offers and the AlphaCall webhook; anything else = preview only |
| `CLICKSEND_USERNAME`, `CLICKSEND_API_KEY` | Vercel | ClickSend account username and API key (texts) |
| `SMS_FROM` | Vercel | The ClickSend New Zealand dedicated short code. NZ carriers only accept texts from a registered short code (ClickSend: 4–6 weeks to provision; 6-digit about NZ$65 setup + NZ$65/month), so texts can't go live before it exists |
| `ALPHACALL_WEBHOOK_SECRET` | Vercel (optional) | Sent as `x-webhook-secret` with each AlphaCall webhook |
| `OFFER_LINK_SECRET` | Vercel (optional) | Signs the offer PDF links; falls back to `CRON_SECRET`. Changing it breaks links already sent |
| `CHROMIUM_PATH` | `.env.local` only | Local Chrome/Chromium for PDFs (Vercel uses the bundled one) |

## Known gaps

- `design/` (the HQ and offer mock-ups) wasn't in the repo, so layouts follow the brief's colours, font and copy, and `public/brand/logo.svg` is a placeholder. Add the files and the screens can be matched exactly.
- Demo activities can't be deleted (append-only). `seed:demo -- --remove` clears everything else. To keep production history clean, seed the demo into a separate Supabase project.
