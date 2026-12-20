# Stage 8: Canada (core + Tier 1 niches)

Built 2026-12-20, Overture 2026-11-18.0, extractor v20, compliance v6. $0 (no LLM, no paid APIs).

## Result: 8,268 Canadian leads (1,893 tier A), added to the lead list as a separate data set

| Niche | Kept businesses | Crawl success | Phone confirmed (of crawled) | Email on own site (of crawled) | Tier A | Leads |
|---|---:|---:|---:|---:|---:|---:|
| dental | 14,733 | 76% | 88% | 58% | 798 | **3,870** |
| auto_repair | 21,325 | 56% | 72% | 53% | 160 | **1,044** |
| law_small | 11,273 | 69% | 80% | 69% | 172 | **939** |
| veterinary | 3,232 | 78% | 91% | 74% | 207 | **733** |
| chiropractic | 4,928 | 73% | 85% | 62% | 85 | **458** |
| electrical | 4,716 | 70% | 83% | 69% | 52 | **253** |
| hvac | 4,057 | 72% | 82% | 63% | 121 | **239** |
| roofing_restoration | 4,158 | 71% | 84% | 69% | 107 | **239** |
| plumbing | 3,943 | 71% | 85% | 68% | 91 | **214** |
| locksmith | 1,079 | 63% | 85% | 59% | 25 | **74** |
| garage_door | 830 | 76% | 85% | 57% | 31 | **68** |
| pest_control | 1,104 | 76% | 84% | 61% | 14 | **57** |
| towing | 1,712 | 64% | 81% | 60% | 17 | **49** |
| septic | 455 | 77% | 90% | 69% | 13 | **31** |
| **All** | 77,545 | 69% | 83% | 62% | 1,893 | **8,268** |

- **Universe:** 95,464 raw places, of which 77,545 were kept after removing chains, brands, closed businesses
  and duplicates. 57,107 websites; 39,114 crawled successfully. The rest were dead, robots-disallowed, offsite
  or blocked.
- **Quebec** is included (owner decision): 128 leads. They get **no opener**, because the templates are
  English, and English-only signal rules find fewer of them. French rules come with the EU language batch.
- **Calling windows** are clipped to Canada's 09:00 start (CRTC Telemarketing Rules).

## Quality rules added in this stage

1. **Website main phone (owner decision).** A number the business publishes as its main number on its own
   site is accepted when the listing has none, or when the listed number isn't on the site. Conditions:
   - it's on the homepage as click-to-call, or on 2+ pages;
   - it's not labelled fax and isn't toll-free;
   - the homepage shows at most 3 numbers;
   - the name matches strongly (v20).

   **Precision:**
   - v19: 16/20. The misses were weak generic-word name matches ("Jd Lawyers" on another firm's site).
   - v20: 20/20, then 11/12. The miss: "Maple Grove Chiropractic" matched "Maple Grove Dental" through a
     shared place name.
   - Result: 674 leads, mostly dental offices whose listings carry call-tracking numbers while their sites give
     the real office line.
2. **Pain evidence required (compliance v6, owner: "very high conversion probability").** Every lead needs at
   least one of:
   - voicemail text
   - hiring a receptionist
   - phone-only booking
   - limited hours

   One phone line / no online booking / no chat still add to the score but can't carry a lead.
   - Effect on Canada: 12,964 → 8,268.
   - US rows already published are unchanged; the rule applies to every new export.
3. **Bugs fixed on the way:**
   - re-extraction compared the site with a previously adopted number and undid every adopted phone
     (regression test added);
   - an adopted number stuck after a stricter rule rejected it (now undone on re-extraction);
   - page titles weren't normalized for apostrophes in the name match.

## Notes

- Expected ~22k at the 13% yield. The stricter pain rule and the 68% crawl success brought it to 8,268. Most
  of the gap is the pain rule (12,964 before it).
- Tier 2 niches (insurance, accounting, real estate, salons and more) are not configured yet. Next for Canada
  and the US.
