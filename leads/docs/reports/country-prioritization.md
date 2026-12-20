# Which countries next: lead supply × affordability × callability

Written 2026-12-20. The question: which countries can deliver the most **high-quality** leads for a
~$299-389/mo AI receptionist, and which can **afford** it?

## How this was measured

- **Lead supply (measured):** one read-only pass over the whole Overture Places release (2026-11-18.0,
  ~10 min, $0). It counts every place in our niche codes per country: the 7 core niches, the Tier 1 niches
  and the planned Tier 2 niches.
  - **Site + phone** = has a website AND a phone AND no brand tag. That's the pool our pipeline can turn into
    verified leads, since the phone must be confirmed on the business's own site.
  - Script: one-off, in the session scratchpad. Counts below.
- **Expected leads:** in the US, roughly **20%** of site+phone rows become tier A/B leads that pass the gate
  (core 83.5k of ~363k; the Tier 1 pilot ~17%). Elsewhere that only holds once the signal rules work in the
  local language. Today they are English-only.
- **Affordability:** the product price against what a full-time receptionist costs the business (the real
  alternative). Pay figures are approximate (statutory minimums and job-site medians, 2025-26) and
  need checking before pricing decisions.
- **Callability:** whether a business can be cold-called by a human under local rules. These are summaries
  from secondary sources, **not legal advice**; counsel signs off per country before calling.

## Results

| Country | Raw rows | Site + phone | Expected A/B leads | Product vs a receptionist's monthly cost | Cold-calling businesses | Language work |
|---|---:|---:|---:|---|---|---|
| **US** | 2,845,738 | 929,939 | ~186k (90k built) | ~10% (≈$3,100/mo, $17.85/h) | Allowed for human callers. AI voice to mobiles needs consent | none |
| **UK** | 516,533 | 208,783 | ~42k | ~11% (≈£2,100/mo) | Allowed; screen numbers against CTPS (companies) and TPS (sole traders) | none |
| **Canada** | 220,839 | 48,884 | ~10k | ~11-13% | Calls to businesses are exempt from the DNCL; telemarketing rules apply; automated/ADAD sales calls need express consent | some French (Quebec) |
| **Australia** | 168,427 | 42,227 | ~8k | ~9% (≈A$4,900/mo) | Business numbers can't be on the Do Not Call Register; telemarketing standard (hours, ID) still applies | none |
| **New Zealand** | 23,278 | 2,353 | ~0.5k | ~13% | No DNC register for businesses | none |
| **Ireland** | 15,479 | 1,437 | ~0.3k | ~11% | Allowed with conditions (verify) | none |
| **Germany** | 621,681 | 333,688 | ~67k | ~11% | **Hardest:** business calls need "presumed consent" (UWG §7), interpreted narrowly | German rules |
| **France** | 493,329 | 154,777 | ~31k | ~11% | Business calls about their trade allowed; 2026 consumer opt-in reform (sole traders may count as consumers) | French rules |
| **Netherlands** | 134,327 | 67,377 | ~13k | ~11% | Verify | Dutch rules |
| **Spain** | 338,234 | 100,832 | ~20k | ~15% | Grey: since 2023 calls need consent or legitimate interest (AEPD); autónomos are risky | Spanish rules |
| **Italy** | 478,877 | 107,598 | ~22k | ~15-17% | Verify (Registro delle Opposizioni) | Italian rules |
| Belgium / Austria / Switzerland | 103k / 54k / 85k | 32k / 25k / 31k | ~6k / 5k / 6k | ~9-11% | Verify | FR/NL/DE |
| Nordics (SE, DK, NO, FI) | 173k | 60k | ~12k | ~8-10% | Verify | 4 languages |
| India | 192,642 | 12,917 | - | **>100%**: a receptionist (≈$180-240/mo) costs less than the product | - | - |
| Brazil | 816,386 | 6,601 | - | ~60-70% | - | - |
| Mexico | 349,154 | 3,054 | - | ~70% | - | - |

## What the numbers say

1. **The US is still the biggest prize by far.** 930k site+phone rows, of which our 90k list covers the core
   and a Tier 1 sample. US Tier 2 alone is 449k site+phone rows (~90k leads). Keep going here first.
2. **The UK is the best second country.** 209k site+phone rows: more than Canada, Australia, New Zealand and
   Ireland combined. English (no rule rewrite), affordable, and live calls to businesses are allowed after
   CTPS/TPS screening.
3. **Canada and Australia are worth doing, but smaller than they look** (49k and 42k site+phone). Overture
   lists websites and phones for only 22-25% of their places, versus 33% in the US. Both are cheap to add,
   being English with business-friendly calling rules.
4. **New Zealand and Ireland are too thin in Overture** (2.4k and 1.4k site+phone). They'd need another data
   source, such as an official business register (but those rarely publish phone numbers). They're nice to
   have, not a priority.
5. **Germany has the biggest non-US supply (334k), but is the riskiest to cold-call.** France, the Netherlands
   and Spain come next. All need the signal rules rebuilt and graded in the local language before the list can
   be trusted, plus a counsel review.
6. **India, Brazil, Mexico and similar are out at this price.** A human receptionist costs about the same as or
   less than $299, and Overture has almost no website/phone data there (1-7% of places).

## Recommended order

1. **US Tier 2 + the rest of Tier 1** (largest yield, no new engineering).
2. **English-speaking batch: UK → Canada → Australia (+ NZ/IE as a bonus).**
   - Engineering: per-country phone parsing, regions/provinces, time zones and calling windows, chain lists,
     and compliance config.
   - UK only: CTPS/TPS screening, a paid subscription and the one new cost.
3. **EU language batch: France and the Netherlands first, then Germany (after counsel), Spain and Italy.**
   Each language needs its own signal rules with a precision-graded sample, the same process as v7-v19 in
   the US.
4. **Not now:** India, Brazil, Mexico, the Philippines and South Africa (affordability and data both fail).

Pricing idea to test: local list prices (£299, €299, A$449, C$399). For an AU business, A$299 reads like a
discount, while in Spain or Italy €299 is a bigger share of costs.

## Sources (summaries; verify against primary texts)

- CRTC: calls to businesses are exempt from the National DNCL; telemarketing and ADAD rules still apply
  ([crtc.gc.ca bulletin 2009-282](https://crtc.gc.ca/eng/archive/2009/2009-282.htm),
  [Unsolicited Telecommunications Rules](https://crtc.gc.ca/eng/trules-reglest.htm)).
- Australia: business numbers can't be registered; the telemarketing standard still applies
  ([donotcall.gov.au](https://www.donotcall.gov.au/Industry/Industry-Overview/Industry-Standards),
  [DNCR industry guide](https://www.donotcall.gov.au/media/1212/dncr-industry-guide.pdf)).
- UK / Germany / France B2B calling summaries
  ([fullenrich](https://fullenrich.com/blog/gdpr-b2b-cold-calling),
  [tomba: Germany](https://tomba.io/blog/cold-calling-in-germany),
  [it-recht-kanzlei](https://www.it-recht-kanzlei.de/Kommentar/11758/Telefonkontakt_B2B.php)).
- Spain: Ley 11/2022 art. 66.1.b and AEPD Circular 1/2023
  ([BOE](https://www.boe.es/eli/es/cir/2023/06/26/1/con),
  [Hogan Lovells](https://www.hoganlovells.com/en/publications/new-rules-for-phone-marketing-in-spain)).
- Pay: [Indeed US receptionist](https://www.indeed.com/career/receptionist),
  [Jooble UK](https://uk.jooble.org/salary/receptionist),
  [Employment Hero AU](https://employmenthero.com/career-advice/receptionist/salary/). Other countries use
  approximate statutory minimum wages (to verify).
