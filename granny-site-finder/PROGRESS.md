# TIER 1 SITES SO FAR: 1,280

| Area | Sites processed / total | Tier 1 | Tier 2 | Likely | Review | Fail | % done | Current stage | Est. finish (NZ) | Last updated (NZ) |
|---|---|---:|---:|---:|---:|---:|---:|---|---|---|
| Henderson | 12,165 / 12,165 | 310 | 658 | 271 | 3,298 | 5,321 | 100.0% | done | done | Tue 22 Dec 07:44 |
| West Auckland | 49,748 / 82,081 | 970 | 2,307 | 0 | 31,975 | 28,848 | 83.0% | 5/5 placement 20,900/53,233 | ~Tue 22 Dec 07:44 | Tue 22 Dec 07:44 |
| North Shore | 35,129 / 100,945 | 0 | 0 | 0 | 33,291 | 35,129 | 72.0% | 5/5 placement 0/65,816 | — | Tue 22 Dec 07:44 |
| Central Auckland | 49,095 / 99,436 | 0 | 0 | 0 | 31,244 | 49,095 | 72.0% | 5/5 placement 0/50,341 | — | Tue 22 Dec 07:44 |
| East Auckland | 20,529 / 46,546 | 0 | 0 | 0 | 13,012 | 20,529 | 72.0% | 5/5 placement 0/26,017 | — | Tue 22 Dec 07:44 |
| South Auckland | 43,556 / 112,494 | 0 | 0 | 0 | 45,110 | 43,556 | 72.0% | 5/5 placement 0/68,938 | — | Tue 22 Dec 07:44 |

- *Processed* = sites with a final answer: failed at the rules stage, or run through placement.
- *Tier 1* = `presets.tier1` (clearance ≥ 0.5 m, rear yard, coverage ≤ 45%, parcel ≥ 500 m², mean slope ≤ 1:8, hazard ≥ 3 m, narrow access OK with a crane); *Tier 2* = `presets.tier2` (pass + a flat fits within the standard filters) minus Tier 1. Pass sites only, excluding fits within 3 m of an overland flow path.
- Likely / review / fail come from the rules stage (blank until it has run for that area).
- Finish times are estimates from the current stage's rate; % done is weighted by stage.
- Updated automatically every 30 minutes while the runs are going; an hourly check-in restarts the run or this counter if either has stopped (logged below).

## Restarts

- Mon 21 Dec 00:10 NZ — progress counter restarted
- Mon 21 Dec 00:10 NZ — container reclaimed while the session was idle (~10:33 UTC); batch run restarted from cache as a tracked background task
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
