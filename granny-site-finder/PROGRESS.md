# TIER 1 SITES (ALL AREAS, DEDUPED): 13,317

**Final — all areas done.** Combined across Henderson + 5 urban areas, each site counted once
(441,502 unique sites; all 12,165 Henderson sites are also in West Auckland, and the Henderson row is kept):
Tier 1 **13,317** (3-bed qualifies 10,502; 2-bed only 2,815; crane needed 8,325),
Tier 2 **30,472**. Combined list: `output/auckland_tier1_tier2_deduped.csv`.
The per-area table below is not deduped (Henderson is also inside West Auckland), so its Tier 1 column sums to more.

| Area | Sites processed / total | Tier 1 | Tier 2 | Likely | Review | Fail | % done | Current stage | Est. finish (NZ) | Last updated (NZ) |
|---|---|---:|---:|---:|---:|---:|---:|---|---|---|
| Henderson | 12,165 / 12,165 | 310 | 658 | 271 | 3,298 | 5,321 | 100.0% | done | done | Tue 22 Dec 19:29 |
| West Auckland | 82,081 / 82,081 | 2,375 | 5,801 | 0 | 32,895 | 28,848 | 100.0% | done | done | Tue 22 Dec 19:29 |
| North Shore | 100,945 / 100,945 | 2,988 | 11,162 | 0 | 34,560 | 35,129 | 100.0% | done | done | Tue 22 Dec 19:29 |
| Central Auckland | 99,436 / 99,436 | 3,070 | 5,713 | 0 | 32,150 | 49,095 | 100.0% | done | done | Tue 22 Dec 19:29 |
| East Auckland | 46,546 / 46,546 | 1,347 | 3,092 | 0 | 13,471 | 20,529 | 100.0% | done | done | Tue 22 Dec 19:29 |
| South Auckland | 112,494 / 112,494 | 3,521 | 4,696 | 0 | 45,803 | 43,556 | 100.0% | done | done | Tue 22 Dec 19:29 |

- *Processed* = sites with a final answer: failed at the rules stage, or run through placement.
- *Tier 1* = `presets.tier1` (clearance ≥ 0.5 m, rear yard, coverage ≤ 45%, parcel ≥ 500 m², mean slope ≤ 1:8, hazard ≥ 3 m, narrow access OK with a crane); *Tier 2* = `presets.tier2` (pass + a flat fits within the standard filters) minus Tier 1. Pass sites only, excluding fits within 3 m of an overland flow path.
- Likely / review / fail come from the rules stage (blank until it has run for that area).
- Finish times are estimates from the current stage's rate; % done is weighted by stage.
- Updated automatically every 30 minutes while the runs are going; an hourly check-in restarts the run or this counter if either has stopped (logged below).

## Restarts

- Mon 21 Dec 02:10 NZ — batch hit the 2-hour task limit during West Auckland placement (45,160/61,910); relaunched, placement resumes from checkpoint
- Mon 21 Dec 04:10 NZ — batch hit the 2-hour task limit during North Shore LINZ lookups (42,000/100,945); relaunched, lookups replay from cache
- Mon 21 Dec 06:10 NZ — batch hit the 2-hour task limit during North Shore LINZ address lookups (16,000/100,945); relaunched, per-site lookups replay from cache
- Mon 21 Dec 08:10 NZ — North Shore exported; batch hit the 2-hour task limit at the start of Central Auckland; relaunched from cache
- Mon 21 Dec 10:10 NZ — batch hit the 2-hour task limit during Central Auckland LINZ lookups; relaunched, lookups replay from cache
- Mon 21 Dec 12:10 NZ — batch hit the 2-hour task limit during Central Auckland address lookups; relaunched, lookups replay from cache
- Mon 21 Dec 14:10 NZ — batch hit the 2-hour task limit during East Auckland LINZ lookups; relaunched, lookups replay from cache
- Mon 21 Dec 16:11 NZ — South Auckland ingest failed: ArcGIS rejected deep offsets on a 471k-feature overland-flow query (Franklin). Fixed with tiled council queries skipping all-rural tiles; batch relaunched
- Mon 21 Dec 18:11 NZ — batch hit the 2-hour task limit during South Auckland LINZ lookups; relaunched, lookups replay from cache
- Mon 21 Dec 18:25 NZ — LINZ began rejecting the saved API key (HTTP 403 invalid-api-key) at 18:05 NZ during South Auckland address lookups. Batch paused; it resumes automatically once LINZ accepts the key
- Mon 21 Dec 21:34 NZ — LINZ accepts the key again; batch resumed from cache
- Mon 21 Dec 21:38 NZ — progress counter restarted
- Mon 21 Dec 23:23 NZ — South Auckland placement failed 3 times on a GEOS topology error in one site geometry; fixed (repair invalid shapes, 1 cm snap fallback) and relaunched from the placement checkpoint
- Mon 21 Dec 23:58 NZ — Found that 68k sites in West/North Shore/Central/East and 92k in South had failed LINZ lookups (HTTP cache file-handle leak; LINZ key outage) and were exported without title or building data. Fixed the leak, added a failed-lookup guard, reset all five areas and started a full rerun from cache
- Tue 22 Dec 01:58 NZ — batch hit the 2-hour task limit during North Shore LINZ lookups (rerun); relaunched from cache
- Tue 22 Dec 03:58 NZ — East Auckland exported; batch hit the 2-hour task limit during South Auckland LINZ lookups; relaunched from cache
- Tue 22 Dec 05:58 NZ — batch hit the 2-hour task limit during South Auckland LINZ lookups (100,000/112,494); relaunched from cache
- Tue 22 Dec 07:22 NZ — placement + export re-run for all areas with 2 m clearance from every building (granny-flat exemption)
- Tue 22 Dec 09:22 NZ — batch hit the 2-hour task limit during South Auckland 2 m placement re-run; relaunched from checkpoint
- Tue 22 Dec 19:27 NZ — all areas exported with 2 m clearance from every building; South Auckland finished ~09:20 NZ, counter stopped before its final update; final update written by hand

## 24 Dec 2026: 3-bed at 65 m² (6.0 × 10.8 m), all areas re-placed

Only the 3-bed was re-placed; every 2-bed result is unchanged. Combined, deduplicated list
(`output/auckland_tier1_tier2_deduped.csv`, loaded into Plus One HQ):

| Area | Tier 1 (was) | Tier 2 (was) |
|---|---:|---:|
| Henderson | 317 (310) | 653 (658) |
| West Auckland (excl. Henderson) | 2,108 (2,081) | 5,145 (5,151) |
| North Shore | 2,996 (2,988) | 11,163 (11,162) |
| Central | 3,080 (3,070) | 5,703 (5,713) |
| East | 1,355 (1,347) | 3,069 (3,092) |
| South | 3,549 (3,521) | 4,681 (4,696) |
| **Total** | **13,405 (13,317)** | **30,414 (30,472)** |

- Tier 1 that fit the 3-bed: 12,807 (was 13,054); 2-bed only: 598 (was 263); 3-bed needs a crane: 7,898 (was 8,128).
- 286 sites joined the list and 256 left; the 256 had no campaign history and were removed from HQ.
- Investment Priority Area (PROVISIONAL, FDS joint priority areas): 3,665 sites. Mt Roskill 556/1,070, Tāmaki 511/427,
  Māngere 455/339, Westgate 93/197, Drury 4/7, Red Hills 1/5 (Tier 1/Tier 2).

### 28 Dec 2026: 65 m² re-run confirmed

- All six areas finished the 3-bed re-placement on 24 Dec (Henderson, West Auckland, North Shore, Central, East,
  South), and the combined list above is final: **Tier 1 13,405, Tier 2 30,414** (43,819 sites).
- The live HQ database matches it exactly: same per-area counts, 43,819 plans, and every 3-bed footprint is
  6.0 × 10.8 m (none left at the old 70 m² sizes).
- Caveat: `output/south_auckland_leads.csv.gz` (South's full output, every site including fails) is still the
  21 Dec, pre-65 m² version. The 65 m² South file was too large to commit uncompressed and was lost when the
  session's container was replaced. South's 65 m² Tier 1 and Tier 2 sites are in
  `output/auckland_tier1_tier2_deduped.csv`, which is what HQ uses. Re-running South
  (`rules`, `place --products 3bed`, `export`) regenerates the full file.
