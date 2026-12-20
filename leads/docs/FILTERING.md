# How a listing becomes a lead (filtering, scoring, gate) — for review

Written 2026-12-20 from the code and config as committed (extractor v20, scoring v6, compliance v7).
**Report only: no rules were changed to write it.**

**Where the numbers come from:**
- **Canada:** measured, from the Canada build in this workspace (re-scored and re-gated under the current
  rules).
- **US:**
  - the committed reports (`stage1-pilot-*.md`, `stage7-scale-out.md`, `tier1-universe.md`,
    `tier1-pilot.md`);
  - the published US list (90,037 leads with their reasons), re-checked against today's rules.
  - The US database itself was lost with an earlier cloud workspace, so a few US steps are marked
    "not recorded" and will be measured on the rebuild.

## The funnel at a glance

| Step | US (core 7 + Tier 1) | Canada (core 7 + Tier 1) |
|---|---:|---:|
| 1. Raw Overture listings in our niche codes | ~931k core + 266,399 Tier 1 | 95,464 |
| 2. After exclusions, chain rules and duplicate merging ("kept") | 726,012 core + 183,238 Tier 1 | 77,545 |
| 3. Kept with their own website | ~70-80% (by niche) | 60,896 (57,107 distinct sites) |
| 4. Website crawled successfully | core mostly crawled; ~72k auto-repair sites left queued | 39,114 sites (50,607 businesses) |
| 5. Phone confirmed on their own site | not recorded | 36,176 businesses |
| 6. Score tier A or B | 82,842 (before scoring v6) | 13,277 |
| 7. **Pass the gate = on the call list (Band 1)** | **53,452** under today's rules (83,503 before v6/v7) | **8,140** |
| — Tier C "no pain evidence" file (A/B but no pain signal) | 36,585 | 4,653 |
| — Quebec, kept but never dialled | – | 14,392 |

## Step 1. Raw listings (Overture Maps, open data)

Every place in Overture whose **primary** category code is one of our niche codes, in the country (e.g. `plumbing`,
`dental_clinic`, `attorney_or_law_firm`, `key_and_locksmith`). The code-to-niche mapping is in
`config/categories/*.yaml`. Excluded subcategories, such as supply stores, dental labs and door sales, are
dropped here.

## Step 2. Exclusions (first matching reason wins, in this order)

| # | Rule | What it catches | Canada |
|---|---|---|---:|
| 1 | `no_name` | listing has no name | 22 |
| 2 | `closed` | Overture marks it closed | 17 |
| 3 | `institution` | website on .edu / .mil (university clinics, military) | 0 |
| 4 | `referral_listing` | lead-gen listings ("Emergency Dentist 24/7", "Plumber Near Me") | 5 |
| 5 | `brand_wikidata` | Overture links it to a known brand | 223 |
| 6 | `chain_name_pattern` | a known chain/franchise name at the **start** of the name ("Aspen Dental – X", "Mr. Lube"), or anywhere for the "contains" list | 2,287 |
| 7 | `answering_vendor` | the listing *is* an answering service | 0 |
| 8 | `exclusion_keyword` | supply houses, labs, "university of", hospitals, shelters | 302 |
| 9 | `chain_multi_location` | **the same website at 10+ locations** (distinct postcodes) | 6,562 |
| 10 | `chain_name_network` | the same name at 10+ locations where 50%+ share one website | 58 |
| | **Total excluded** | | **9,476** |

US example (pilot build of plumbing, HVAC and dental, 316,270 raw):
- chain_multi_location 13,446
- chain_name_pattern 6,683
- closed 5,303
- exclusion_keyword 1,616
- brand_wikidata 849
- chain_name_network 512
- institution 469
- referral_listing 305
- no_name 25

Tier 1 chain checks (`tier1-universe.md`):
- locksmith lost 19,773 to `chain_multi_location`, mostly KeyMe and Minute Key kiosks;
- garage door lost 6,129, mostly Home Depot installation pages and lead-gen networks.

**Kept but flagged (not excluded):**
- 2-9 locations: the `multiple_locations` flag, a value signal (Canada: 8,230);
- a phone shared by 3+ listings: `shared_phone`, blocked later at the gate (Canada: 407);
- a generic name;
- a name repeated in many places with different websites.

**Finding for review:** in Canada about 1,200 businesses were excluded as "chains" only because their listed
website is a **directory page** (yp.ca 858, pj.ca 236, pagesjaunes.ca 104). They should be treated as "no
website" instead. Fix: add these domains to the directory list (`global.yaml`).

## Step 3. Duplicate merging

Listings are merged (union-find, so chains of matches collapse) when they share:
- a **phone number**;
- the **same website + postcode**;
- or the **same normalized name + postcode**.

Phone numbers listed by more than 3 records (call centres, tracking numbers, franchise lines) are never used to
merge.

| | US pilot (3 niches) | Canada |
|---|---:|---:|
| Merged by phone | 44,060 | 7,652 |
| Merged by website + postcode | 8,179 | 731 |
| Merged by name + postcode | 1,025 | 60 |
| Duplicates merged (rows) | 53,264 | 8,443 |
| Numbers never used to merge (shared by >3) | 1,390 | 108 |

## Step 4. Phone rules

1. **Normalization:** every number is converted to international format (E.164) for the business's country.
   - **Flagged:** invalid, toll-free, premium/shared-cost, obvious fakes (555-01xx, repeated digits) and
     foreign numbers (e.g. a US number on a Canadian listing).
   - The gate blocks all of these.
2. **Status:**
   - **unverified** = listed by Overture only.
   - **likely** = listed by Overture **and** found on the business's own website, **or** adopted as the site's
     main number (rule 3).
   - **verified** needs a paid line-type lookup, which is not used.
   - **The gate requires `likely`.**
3. **Website main number** (owner decision, Stage 8). When the listing has no number, or its number isn't on
   the site, the site's own main number is used. All of these must hold:
   - it's on the homepage as click-to-call, or on 2+ pages;
   - it isn't labelled fax and isn't toll-free;
   - the homepage shows at most 3 numbers;
   - the business's distinctive name words are on the site, with one in the domain or title (v20).

   **Measured precision:** v19 16/20, then v20 20/20 and 11/12 (31/32 combined). Canada: 2,436 adoptions.
   The US list predates this rule; it applies on the rebuild.
4. **Blocked at the gate:**
   - listed number not on the site and no main number to adopt (`phone_not_on_site`, Canada 3,406);
   - the site's main number is also another website's business (`site_phone_shared`, 218);
   - a number shared by 3+ listings (`shared_phone`, 407);
   - toll-free (795).

## Step 5. Signals from the business's own website

**How the crawl works:**
- Up to a few pages per site: home, contact, booking, careers, about and services.
- Polite: robots.txt honoured, one request at a time per site, a delay of 1 second or more.
- Blocks and bot challenges are never evaded.

Each signal stores the quoted text and the page URL; that quote is what "why this lead" shows.

**Precision** = hand-graded random samples, latest review per signal. A signal under ~90% isn't used for
scoring.

| Signal | Meaning | Points | Measured precision | Canada (true) |
|---|---|---:|---|---:|
| `leave_message_text` | site says callers reach voicemail / "if we miss your call" | **10** (pain) | 45/46 (98%) full review; Tier 1 17/20 → fixed (v18) | 127 |
| `hiring_receptionist` | job post for receptionist / front desk / dispatcher | **8** (pain) | 12/12, 14/14, 8/9; Tier 1 6/6 | 140 |
| `phone_only_booking` | "call to book", no other channel | **6** (pain) | 11/12, 14/14; Tier 1 19/20 | 1,100 |
| `limited_hours_text` | published hours with closures (lunch, Fridays, weekends) | **3** (pain) | 8/8, 8/8, 8/8 | 11,143 |
| `single_phone_number` | only one number on the site | 2 (pain, weak) | count, not graded | 22,852 |
| `emergency_247_claim` | advertises emergency/24-7 service | 2 (pain, weak) | 7/8 → auto 8/12 → Tier 1 20/24 → fixed (v15, v17, v19), then 20/20 | 10,784 |
| `no_online_booking` | no booking widget or link found | 1 (pain, weak) | absence check (pages listed) | 31,239 |
| `no_chat_widget` | no live chat / chatbot | 1 (pain, weak) | absence check | 41,583 |
| `pricing_hints` | published prices | 10 (value) | 7/8, auto 10/10 | 1,666 |
| `multiple_locations` | 2+ locations | 15 (value) | 8/8, electrical 4/6 → fixed (v14), auto 7/8 → fixed (v15) | 1,373 |
| `new_patients_welcome` | "accepting new patients/clients" | 5 (value) | 16/24 → fixed (v17) → 20/20 | 5,392 |
| `owner_operated` | family / owner-run wording | 25 (fit) | 13/13, 8/8, 8/8 | 4,994 |
| `uses_answering_service` | already has an answering service or AI | **disqualifier** | 11/12 | 123 |
| `is_chain` (franchise disclaimer) | "independently owned and operated" | **disqualifier** | 10/12 → fixed (v4) | 282 |

**Strong pain** = voicemail text, hiring a receptionist, phone-only booking. **Pain** = those plus limited hours.
**Weak** = one phone line, emergency claim, no online booking, no chat.

## Step 6. The score

`Total = 0.35 × Pain + 0.25 × Value + 0.25 × Reachability + 0.15 × Fit`, each part 0-100:

- **Pain** = 100 × (sum of pain points) / 12, capped at 100. So voicemail text (10) + limited hours (3) is
  already 100, while "one phone line + no chat" (3) is 25.
- **Value** = niche value weight × 80, plus pricing 10 and multiple locations 15 (capped at 100).
  - The weight is 0.95 for law, down to 0.55 for auto repair.
  - **Example:** law gets 76 before any evidence.
- **Reachability** = phone points, plus email, minus penalties.
  - Phone: likely 70, unverified 45, none 0.
  - Email: an email on their own site +15.
  - Penalties: listed phone not on site −15, shared phone −10.
- **Fit** = website points, plus owner-operated, minus penalties.
  - Website: works 55, unknown 45, none 35.
  - Owner-operated +25.
  - Penalties: promises live answering −30, website looks like another business −25, name repeated across
    many places −15, generic name −10, thin homepage −5.
- **Dead (total 0):**
  - zero Reachability or zero Fit;
  - any disqualifier: answering service, franchise disclaimer, parked website.

## Step 7. Tiers

| Tier | Rule | US (726k scored, before v6) | Canada (current rules) |
|---|---|---:|---:|
| A | total ≥ 70 **and** at least one strong pain signal (v6) | 13,536 | 1,135 |
| B | 60-69, or ≥ 70 without a strong signal | 69,306 | 12,142 |
| C | 40-59 | 173,376 | 27,373 |
| D | < 40 | 469,794 | 36,895 |
| dead | disqualified / unreachable | 26,917 | 1,275 |

Under v6, 5,994 US A-tier leads drop to B: their only pain signal is limited hours.

## Step 8. The compliance gate (v7), run again at every export

A lead is on the call list only if **all** of these hold. Canada counts how many leads each check blocks; a
lead can fail several.

| Check | Canada blocked |
|---|---:|
| Not suppressed (permanent opt-outs by phone, email, domain or id) | 0 |
| Country enabled (US, CA) | – |
| **Not in a do-not-dial region** (Quebec: AlphaCall is English/Spanish only) | 14,392 |
| Not dead (disqualified / unreachable) | 1,275 |
| Tier A or B | 64,268 |
| At least one evidence reason quoted from the site | 32,913 |
| **At least one pain reason (v6): voicemail, hiring, phone-only, limited hours** | 32,728 |
| Phone present, valid, not toll-free/premium/foreign | 790 + 938 |
| Phone status ≥ likely (confirmed on own site) | 41,369 |
| Not: shared phone / site phone shared / website mismatch / listed phone not on site / no state | 407 / 218 / 3,749 / 3,406 / 464 |
| Email (optional) only if published on their own site | – |
| Source and licence allowed (Overture, open licences) | 3 |

**Passes:** US 53,452 (today's rules, from the published list; 83,503 under v5) and Canada 8,140. A/B leads
that fail only the pain rule go to `tier_c_no_pain.*` beside each export: US 36,585, Canada 4,653.

## Proposed dial bands

- **Band 1 — proven pain.**
  - Passes the gate: A/B with a pain signal. Call first.
  - **1b** = the same pain evidence and a clean, confirmed phone, but a score below B (mostly low-value
    niches). Call after Band 1.
- **Band 2 — weak signals only.** A confirmed phone and a crawled site, but only weak signals (one line, no
  chat, no booking, emergency claim). It's a reasonable test arm; don't call it at scale until outcomes say so.
- **Band 3 — ICP fit, no signal.**
  - In a target niche, not a chain, with a usable listed phone, but no website evidence: no site, crawl
    failed, or nothing found.
  - The phone is usually unconfirmed. Cold calling only, via an experiment.
- Excluded everywhere: blocked numbers, mismatched websites, disqualified, Quebec.

### Canada (measured, all crawled)

| Niche | Kept | Band 1 (of which strong) | Band 1b | Band 2 | Band 3 | Quebec (do not dial) |
|---|---:|---:|---:|---:|---:|---:|
| dental | 14,733 | 3,816 (398) | 459 | 3,187 | 3,435 | 2,462 |
| auto_repair | 21,325 | 1,013 (202) | 1,031 | 2,224 | 9,664 | 4,930 |
| veterinary | 3,232 | 724 (178) | 505 | 591 | 633 | 487 |
| law_practice_unknown | 6,694 | 540 (92) | 22 | 2,136 | 2,000 | 1,098 |
| chiropractic | 4,928 | 456 (104) | 407 | 1,426 | 1,358 | 751 |
| electrical | 4,716 | 248 (35) | 22 | 1,420 | 1,493 | 1,066 |
| hvac | 4,057 | 236 (40) | 12 | 1,362 | 1,108 | 735 |
| roofing_restoration | 4,158 | 233 (27) | 5 | 1,384 | 1,198 | 782 |
| law_immigration | 2,494 | 218 (13) | 12 | 830 | 737 | 242 |
| plumbing | 3,943 | 213 (50) | 17 | 1,293 | 1,327 | 704 |
| law_family_law | 827 | 76 (16) | 9 | 330 | 187 | 100 |
| locksmith | 1,079 | 71 (18) | 22 | 333 | 382 | 168 |
| garage_door | 830 | 67 (14) | 7 | 351 | 194 | 105 |
| pest_control | 1,104 | 57 (13) | 5 | 391 | 237 | 269 |
| towing | 1,712 | 49 (8) | 10 | 445 | 689 | 305 |
| law_criminal_defense | 506 | 48 (16) | 2 | 191 | 121 | 79 |
| septic | 455 | 31 (9) | 2 | 160 | 153 | 80 |
| law_personal_injury | 417 | 23 (2) | 1 | 177 | 101 | 8 |
| law_estate_planning | 191 | 11 (1) | 0 | 84 | 56 | 4 |
| law_bankruptcy | 144 | 10 (4) | 0 | 32 | 36 | 17 |
| **Canada total** | **77,545** | **8,140 (1,240)** | **2,550** | **18,347** | **25,109** | **14,392** |



### US (core + Tier 1)

- **Band 1:** measured from the published list where the crawl finished. Auto repair and Tier 1 are projected:
  - auto repair: the Canada rate applied to the US universe;
  - Tier 1: the pilot sample's rate applied to the full universe.
- **Bands 1b, 2, 3:** projected with Canada's per-niche rates. US numbers firm up on the server rebuild.

| Niche | Kept | Band 1: proven pain, A/B | Band 1b: pain, score below B | Band 2: weak signals only | Band 3: ICP fit, no signal | Band 1 source |
|---|---:|---:|---:|---:|---:|---|
| dental | 138,977 | 21,352 | 4,330 | 30,063 | 32,402 | measured |
| law_core | 144,479 | 8,772 | 582 | 48,490 | 41,219 | measured |
| roofing_restoration | 56,802 | 4,136 | 68 | 18,907 | 16,366 | measured |
| hvac | 55,169 | 3,733 | 163 | 18,521 | 15,067 | measured |
| auto_repair | 253,570 | 12,045 | 12,259 | 26,445 | 114,912 | projected (measured 7,004 on the part crawled) |
| plumbing | 39,292 | 2,380 | 169 | 12,885 | 13,224 | measured |
| electrical | 37,723 | 1,974 | 176 | 11,358 | 11,942 | measured |
| veterinary | 34,480 | 5,544 | 5,388 | 6,305 | 6,753 | pilot rate x full universe |
| chiropractic | 60,367 | 5,783 | 4,986 | 17,468 | 16,635 | pilot rate x full universe |
| towing | 22,909 | 632 | 134 | 5,955 | 9,220 | pilot rate x full universe |
| pest_control | 16,369 | 1,159 | 74 | 5,797 | 3,514 | pilot rate x full universe |
| locksmith | 13,580 | 760 | 277 | 4,191 | 4,808 | pilot rate x full universe |
| garage_door | 9,684 | 691 | 82 | 4,095 | 2,263 | pilot rate x full universe |
| septic | 5,152 | 465 | 23 | 1,812 | 1,732 | pilot rate x full universe |
| law_immigration | 6,392 | 546 | 31 | 2,127 | 1,889 | pilot rate x full universe |
| law_estate_planning | 7,085 | 673 | 0 | 3,116 | 2,077 | pilot rate x full universe |
| law_bankruptcy | 7,220 | 492 | 0 | 1,604 | 1,805 | pilot rate x full universe |
| **US total** | **909,250** | **71,139** | **28,741** | **219,141** | **295,829** | |


### Tier 2 niches (projected; rates borrowed from the nearest measured niche)

| Niche (analog) | US | Canada | Australia | UK | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Med spa (chiropractic) | 31,747 | 3,479 | 883 | 1,912 | 4,994 | 8,252 | 7,858 |
| Physiotherapy (chiropractic) | 58,605 | 6,387 | 6,785 | 8,477 | 10,541 | 17,417 | 16,587 |
| Property management (law office) | 56,076 | 3,962 | 2,853 | 19,766 | 5,293 | 20,806 | 17,686 |
| Movers (towing) | 14,374 | 842 | 829 | 1,786 | 461 | 3,476 | 5,382 |
| Landscaping (roofing) | 62,525 | 5,225 | 2,704 | 6,161 | 3,289 | 19,126 | 16,556 |
| Insurance agencies (law office) | 279,068 | 9,191 | 2,345 | 8,560 | 19,158 | 75,305 | 64,012 |

Raw = Overture listings (before exclusions). Bands include 1b in Band 1. Orthodontics/cosmetic dentistry are already in the dental niche (0 new).


### What each expansion adds (Band 1 includes 1b)

| Addition | Kept businesses | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|---:|
| US core + Tier 1 (projected, full crawl) | 909,250 | 99,880 | 219,141 | 295,829 |
| Canada core + Tier 1 (measured) | 77,545 | 10,690 | 18,347 | 25,109 |
| + Tier 2 in US | 376,796 | 36,385 | 122,381 | 108,234 |
| + Tier 2 in Canada | 21,814 | 2,384 | 6,921 | 6,237 |
| + Australia core + Tier 1 | 63,424 | 8,178 | 14,133 | 21,540 |
| + Australia Tier 2 | 12,299 | 1,478 | 3,809 | 3,532 |
| + UK core + Tier 1 | 184,879 | 21,200 | 42,644 | 63,514 |
| + UK Tier 2 | 34,996 | 3,489 | 11,271 | 10,078 |
| **All of the above** | 1,681,004 | 183,683 | 438,646 | 534,072 |


### What this means

- **Band 1 (call now):** ~100k US + ~10.7k Canada today. Tier 2 + Australia + UK bring the total to
  **~184k**.
- **Band 2 (test arm):** ~440k across everything.
- **Band 3 (cold):** ~530k.
- Bands 1 + 2 + 3 together are about **1.16M**. A million *dialable* leads is reachable only if Band 2 is
  called, or Band 3 is called with a cold script. That's an outcomes decision: the pilot1 experiment and the
  AlphaCall outcomes feed should show whether Band 2 converts.

## Caveats

- Tier 2 rates are borrowed from the closest measured niche (shown in brackets) until a Tier 2 pilot measures
  them.
- **Insurance agencies are probably overstated:** many US listings are captive agents (State Farm, Allstate,
  Farmers), which the chain rules will remove.
- UK numbers are before CTPS/TPS screening, which removes an unknown share.
- Kept counts for Australia, the UK and Tier 2 use Canada's (or a flat 75%) keep rate until they are built.
- The US website-phone rule, the Quebec rule and the v6 tier cap apply on the server rebuild. US Band 1 should
  then rise a little (more phones confirmed) and Tier A shrink (strong signal required).
