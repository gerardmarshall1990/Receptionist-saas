# TIER 1 SITES SO FAR: 318

| Area | Sites processed / total | Tier 1 | Tier 2 | Likely | Review | Fail | % done | Est. finish (NZ) | Last updated (NZ) |
|---|---|---:|---:|---:|---:|---:|---:|---|---|
| Henderson | 12,165 / 12,165 | 318 | 662 | 270 | 3,303 | 5,321 | 100.0% | done | Sun 20 Dec 23:23 |
| West Auckland | 0 / ? | 0 | 0 | 0 | 0 | 0 | 0.0% | — | Sun 20 Dec 23:23 |
| North Shore | 0 / ? | 0 | 0 | 0 | 0 | 0 | 0.0% | — | Sun 20 Dec 23:23 |
| Central Auckland | 0 / ? | 0 | 0 | 0 | 0 | 0 | 0.0% | — | Sun 20 Dec 23:23 |
| East Auckland | 0 / ? | 0 | 0 | 0 | 0 | 0 | 0.0% | — | Sun 20 Dec 23:23 |
| South Auckland | 0 / ? | 0 | 0 | 0 | 0 | 0 | 0.0% | — | Sun 20 Dec 23:23 |

Current stage: Henderson: done; West Auckland: M1 ingest; North Shore: not started; Central Auckland: not started; East Auckland: not started; South Auckland: not started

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
