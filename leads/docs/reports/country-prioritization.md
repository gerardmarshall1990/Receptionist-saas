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

> **Correction (2026-12-20):** the first version of this table used a "site + phone + no brand" count.
> Overture fills the brand field for many independent businesses (most Canadian rows, for example), so that
> column undercounted badly. Phones are present on 88-98% of listings everywhere. The real constraint is
> **websites**, so the table now uses rows with a website. The expected-leads figure (~13% of website rows,
> the US core + Tier 1 yield) and the 1M projection were already based on websites and are unchanged.

Counts cover core + Tier 1 + Tier 2 niches.

| Country | Raw rows | With website | With phone | Expected A/B leads (13% of website rows) | Product vs a receptionist's monthly cost | Cold-calling businesses | Language work |
|---|---:|---:|---:|---:|---|---|---|
| **US** | 2,845,738 | 2,206,846 | 95% | ~287k (90k built) | ~10% | Allowed for human callers; AI voice to mobiles needs consent | none |
| **UK** | 516,533 | 331,989 | 93% | ~43k | ~11% | Allowed; CTPS/TPS screening | none |
| **Canada** | 220,839 | 172,601 | 98% | ~22k | ~11-13% | Business calls exempt from the DNCL; telemarketing rules; ADAD needs consent | French (Quebec) |
| **Australia** | 168,427 | 127,543 | 97% | ~17k | ~9% | Business numbers can't be on the DNCR; telemarketing standard applies | none |
| **New Zealand** | 23,278 | 17,413 | 96% | ~2k | ~13% | No DNC register for businesses | none |
| **Ireland** | 15,479 | 9,159 | 95% | ~1k | ~11% | Verify | none |
| **Germany** | 621,681 | 423,110 | 96% | ~55k | ~11% | **Hardest:** presumed consent (UWG §7) | German rules |
| **France** | 493,329 | 272,239 | 90% | ~35k | ~11% | Business calls about their trade allowed (verify the 2026 reform) | French rules |
| **Italy** | 478,877 | 178,107 | 94% | ~23k | ~15-17% | Verify | Italian rules |
| **Spain** | 338,234 | 152,068 | 92% | ~20k | ~15% | Grey (AEPD 2023) | Spanish rules |
| **Netherlands** | 134,327 | 94,461 | 93% | ~12k | ~11% | Verify | Dutch rules |
| Belgium / Austria / Switzerland | 103k / 54k / 85k | 51k / 35k / 45k | ~90% | ~7k / 5k / 6k | ~9-11% | Verify | FR/NL/DE |
| Nordics (SE, DK, NO, FI) | 173k | 108k | ~92% | ~14k | ~8-10% | Verify | 4 languages |
| India | 192,642 | 67,886 | 88% | - | **>100%** | - | - |
| Brazil | 816,386 | 273,896 | 93% | - | ~60-70% | - | - |
| Mexico | 349,154 | 73,266 | 92% | - | ~70% | - | - |

## What the numbers say

1. **The US is still the biggest prize by far:** 2.2M website rows. US Tier 2 alone is roughly 160k leads.
2. **The UK is the best second country** (332k website rows): English, affordable, and live business calls are
   allowed after CTPS/TPS screening.
3. **Canada (173k) and Australia (128k) have good coverage.** Their smaller yield comes from smaller
   economies, not thin data.
4. **New Zealand and Ireland are small countries,** not thin data: about 2k and 1k leads. Cheap to add with the
   English batch.
5. **Germany has the biggest non-US supply but is the riskiest to cold-call.** France and the Netherlands come
   next. All need local-language signal rules plus counsel.
6. **India, Brazil and Mexico fail on affordability,** not on data.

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
