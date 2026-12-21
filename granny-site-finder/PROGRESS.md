# TIER 1 SITES SO FAR: 8,863

| Area | Sites processed / total | Tier 1 | Tier 2 | Likely | Review | Fail | % done | Current stage | Est. finish (NZ) | Last updated (NZ) |
|---|---|---:|---:|---:|---:|---:|---:|---|---|---|
| Henderson | 12,165 / 12,165 | 318 | 662 | 270 | 3,303 | 5,321 | 100.0% | done | done | Mon 21 Dec 23:41 |
| West Auckland | 82,081 / 82,081 | 1,500 | 3,626 | 0 | 49,229 | 20,171 | 100.0% | done | done | Mon 21 Dec 23:41 |
| North Shore | 100,945 / 100,945 | 2,590 | 9,751 | 0 | 42,199 | 31,514 | 100.0% | done | done | Mon 21 Dec 23:41 |
| Central Auckland | 99,436 / 99,436 | 2,861 | 5,208 | 0 | 37,186 | 45,723 | 100.0% | done | done | Mon 21 Dec 23:41 |
| East Auckland | 46,546 / 46,546 | 933 | 2,071 | 0 | 23,467 | 14,609 | 100.0% | done | done | Mon 21 Dec 23:41 |
| South Auckland | 94,605 / 112,494 | 661 | 828 | 0 | 91,979 | 16,425 | 94.8% | 5/5 placement 78,180/96,069 | ~Mon 21 Dec 23:55 | Mon 21 Dec 23:41 |

- *Processed* = sites with a final answer: failed at the rules stage, or run through placement.
- *Tier 1* = `presets.tier1` (clearance ≥ 0.5 m, rear yard, coverage ≤ 45%, parcel ≥ 500 m², mean slope ≤ 1:8, hazard ≥ 3 m, narrow access OK with a crane); *Tier 2* = `presets.tier2` (pass + a flat fits within the standard filters) minus Tier 1. Pass sites only, excluding fits within 3 m of an overland flow path.
- Likely / review / fail come from the rules stage (blank until it has run for that area).
- Finish times are estimates from the current stage's rate; % done is weighted by stage.
- Updated automatically every 30 minutes while the runs are going; an hourly check-in restarts the run or this counter if either has stopped (logged below).

## Restarts

- Sun 20 Dec 23:20 NZ — container restart: West Auckland run and progress counter restarted by hand from cache
- Sun 20 Dec 23:24 NZ — switched to the batch driver (West Auckland, then North Shore, Central, East, South)
- Sun 20 Dec 23:23 NZ — batch run restarted from cache (west_auckland, north_shore, central, east, south)
- Sun 20 Dec 23:23 NZ — progress counter restarted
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
