# Insurance agency pilot: captive-agent losses (2026-12-21)

Pilot: 2,000 sampled agencies per country (batch `insurance-pilot`), after the chain rules ran on the full census.
Numbers are from export 2026-12-21 08:5x, with about 80% of pilot sites crawled; the rest will move them a little.

## 1. Captive agents removed before crawling (full census, not the sample)

| | US | CA |
|---|---|---|
| Overture listings (insurance codes) | 279,091 | 9,198 |
| Kept as possible independents | 154,095 (55%) | 5,375 (58%) |
| Removed: carrier name in listing (State Farm 19.5k, Farmers 13.2k, Allstate 9.0k, American Family 3.7k, ...) | 55,623 (20%) | 1,538 (17%) |
| Removed: same site at many locations (allstate.com, farmers.com, bankerslife.com, primerica.com, ...) | 42,030 (15%) | 2,268 (25%) |
| Removed: brand on Wikidata | 18,422 (7%) | 0 |
| Removed: closed, keywords, other | 8,921 (3%) | 17 (0%) |
| **Captive or chain total** | **~42%** | **~42%** |

## 2. What got through to the gated list

| | US | CA |
|---|---|---|
| Pilot sample | 2,000 | 2,000 |
| No website | 634 | 291 |
| Crawled OK so far | 644 | 867 |
| Band 1 pass | 51 | 54 |
| Band 2 (no pain signal) | 417 | 360 |

- **Band 1 yield is 7.3%** of crawled sites, the second lowest of all niches (dental 37.5%, veterinary 34.4%, med spa 28.7%,
  physio 11.5%, property management 8.6%; landscaping is still mid-crawl).
- **Weak signals.** 86 of 105 Band 1 leads are `1-hours` (limited office hours, which is normal for an agency). Only 19
  are `1-strong` (11 phone-only booking, 5 hiring, 3 leave-a-message).
- **Captive leakage after the rules.** 11 of 882 surviving leads still name a carrier in the name or domain (e.g.
  `garzasf.com`, a State Farm agent site). About 11% more are listed as a person's name only (`Alec Garza`, `Brittany
  Lovio`). These are often captive agents on personal domains, so treat them as possible captives.

## Recommendation

Do **not** build the full insurance niche now. The ~140k US independents would yield roughly 5-6k Band 1 leads, mostly
on the weak hours signal, with some captive leakage. Better uses of crawl time: finish Tier 2, then the deferred US
retries, then AU/UK. Keep the 105 pilot leads on the list as a test. Revisit if their dial outcomes beat the average.
