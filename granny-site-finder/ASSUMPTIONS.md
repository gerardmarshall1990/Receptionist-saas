# Assumptions — granny-flat scanner (`gsf.grannyflat`)

Every judgement call made while building the scanner. Values marked *config* live in `config/defaults.yaml`.

## Overrides to SPEC.md agreed with the user
- **No PostGIS / Docker** (container restarts too often). Spatial outputs are GeoPackage
  (`data/grannyflat/<area>.gpkg`); state, the `sources` table and the HTTP cache are SQLite.
- **Built alongside** the house + 2 units tool as `gsf/grannyflat/`; that tool's behaviour is unchanged.
- **Rules** follow SPEC.md (and the user's corrections): Single House / MHS / MHU / Large Lot / THAB pass; rural
  review; non-freehold review; heritage / special character / SEA / ONF / ONL review.

## Data sources (verified 2026-12-19)
- **Area boundary:** LINZ NZ Suburbs and Localities (layer 113764), fetched by point query at the seed point.
- **Sites:** Auckland Council `AC_Property_Query`, current standard records with no parent (one row per rating
  site), kept if the site's interior point is inside the suburb. Henderson: 12,165 sites.
- **Site geometry:** union of the LINZ NZ Primary Parcels (50772) whose `titles` include the council title
  reference, **excluding** shares in common/access lots (`1/34 SH LOT 3018 …`). Falls back to the council
  boundary when no LINZ parcel matches (`geom_source` says which). Reason: the council boundary includes shared
  lots, which overstated land area by up to 15× in testing.
- **Building outlines:** LINZ NZ Building Outlines (101290). Assigned to a site when the outline's interior point
  lies inside the site geometry.
- **Title type:** LINZ NZ Property Titles (50804), point query at the site interior; live titles only. Owner
  names are never requested (the layer used has none).
- **Bulk LINZ download:** the LINZ Exports API needs the `exports:write` key scope, which the current key lacks.
  LINZ data is therefore fetched per site via the vector query API (3 cached requests per site, max 100 results
  each). Adding that scope would make large areas faster; results would be the same.
- **Zones, hazards, overlays:** Auckland Council ArcGIS services named in `config/defaults.yaml`, clipped to the
  area bounding box + 250 m. Zones are operative only (`VERSIONSTATUS=4`). Coastal inundation =
  `Coastal_Inundation_1_per_cent_AEP_Plus_1m_Control` (the Unitary Plan control layer). SEA uses land types only
  (TYPE 1 Terrestrial, 4 Land); marine SEA is ignored.
- **Overland flow paths:** all catchment groups (≥2,000 m² upstream catchment), as lines.
- **LiDAR:** LINZ 1 m DEM from the public `nz-elevation` bucket; the newest collection covering the area wins
  (Henderson: Auckland part 1, 2024, 6 tiles), mosaicked to `data/grannyflat/<area>_dem.tif`.
- **Addresses:** the council property record's formatted address is used (one per site) rather than LINZ NZ
  Addresses; both describe the same site.

## M2 rules
- **Zone** = the operative zone with the largest overlap with the site (Road and Water polygons ignored).
  `zone_share` records how much of the site that zone covers; split-zoned sites are not flagged separately.
- Zones that are neither residential (pass list) nor rural/settlement (review) **fail**, e.g. business, open
  space, special purpose, Future Urban.
- **Building classification (hand-check 1, user decision; `gsf/grannyflat/classify.py`, thresholds in *config*
  `buildings`).** Every outline gets a class (main_house / garage / sleepout / second_dwelling / shed / unknown),
  the evidence text and `decided_by` (geometry / address / vision / none), stored in the `building_class` layer.
  - Main house = largest outline, if ≥ 60 m² (**my assumption** for "big enough to be a main house"). Otherwise
    the site has no main house → review `NO_MAIN_OUTLINE` (never fail).
  - < 15 m² shed; ≥ 90 m² second outline = second_dwelling (fail).
  - LINZ NZ Addresses (layer 123113, current land addresses within 1 m of the parcel): 2+ addresses and a second
    outline ≥ 45 m² = second_dwelling on address evidence (**my threshold**: below 45 m² it is more likely a garage
    with a stray address). 2+ addresses but no separate second outline → review `MULTI_ADDRESS` (**my addition**:
    attached unit or duplex under one roof outline; the user's rules did not cover this case).
  - LINZ outline `use` attribute: checked; in Henderson it is "Unknown" for 99 % of outlines and otherwise only
    School / Hospital / supermarket, so it is recorded as evidence but never decides garage vs dwelling.
  - Garage by geometry: 15–45 m², compact (min-rectangle aspect ≤ 2.5 and outline fills ≥ 85 % of it — **my
    definition of compact**), and within 8 m of the road frontage or 3 m of a shared access lot (council lot minus
    the owned lots) — **my distances**; a private access leg inside the site is not detected as a driveway.
  - Everything else (45–90 m², and any second outline that is not clearly a garage) → aerial crop → Claude vision
    (garage / sleepout / dwelling / unsure + confidence; `claude-opus-5-5`, effort low, structured JSON output,
    server-side refusal fallback on). Confidence < 0.70 (*config*) or unsure → unknown → review
    `SECOND_OUTLINE_REVIEW`. Results cached in `state.sqlite` table `vision`, crops in `data/grannyflat/crops/`.
  - Spend guard: estimated cost (usage tokens × $4 / $20 per MTok, *config*) is accumulated across runs in
    `state.sqlite` kv `vision_spend_usd`; calls stop at $30 (*config* `budget_usd`), remaining outlines → review.
    With 4 worker threads it can overshoot by at most a few calls (cents).
  - The Claude API key cannot be a network secret: the environment proxy never adds secrets to requests to
    api.anthropic.com. It must be a real `ANTHROPIC_API_KEY` environment variable (or in `.env`).
  - **No `ANTHROPIC_API_KEY` in this container**: vision is skipped and every ambiguous outline is `unknown` →
    review, as instructed. Re-running `classify` with a key fills them in (cached results are reused).
  - Aerial imagery: LINZ "Auckland 0.075m Urban Aerial Photos (2024-2025)" from the open nz-imagery S3 bucket
    (CC BY 4.0, no key), not LINZ Basemaps (which needs a key). Tile names are computed from NZTM coordinates on
    the NZ 1:1000 grid (480 × 720 m tiles in 24 × 36 km Topo50 sheets, letters skip I and O), calibrated against
    three published tiles. Crops: outline bounds + 15 m, target outline red, other outlines on the site yellow.
- **Coverage after the flat** = (all building outlines, sheds included + roof allowance) ÷ site area; limit 50 %
  (*config*). The rule passes if at least one product is within the limit. Outlines are roof plan, which
  slightly overstates footprint where eaves overhang.
- **Overlays:** any intersection with the site triggers review (not just the building area).

## M3 placement
- Buildable area = site eroded 2.0 m (*config*, mitred corners) − main_house and second_dwelling outlines grown
  2.0 m − garage / sleepout / unknown outlines grown 2.0 m (*config* `accessory_clearance_m`) − sheds grown 2.0 m
  (*config* `shed_clearance_m`) − hazard polygons − overland flow path lines grown 1.0 m each side (*config*; lines have no width
  in the data).
- **FITS_IF_GARAGE_REMOVED:** for each product that does not fit, placement is re-run with garage and sleepout
  outlines removed (unknown outlines stay). If nothing fits as the site stands but something fits without them,
  `lead_type` = FITS_IF_GARAGE_REMOVED (a separate lead type; status unchanged). Coverage is not recomputed
  without the garage (sites already failing coverage were not placed).
- **OLFP_NEAR:** if any placed footprint (with eaves) is within 3.0 m (*config* `olfp_near_m`) of an overland
  flow path line, the site goes to review. Conservative: flagged even if the other product sits further away.
  `status_m2` keeps the pre-placement status; `status` is the final one.
- Footprints get 0.6 m eave allowance on every side (*config*).
- **Rotation 0–175° in 5° steps, not 0–90°**: a rectangle repeats every 180°, so 0–90° misses half the
  orientations (a 7 × 10 at 100° is not any 0–90° rotation of itself).
- Search: candidate centres on a 1 m grid at 10° steps, then refined to 0.25 m / 5° around the best; if nothing
  fits on the coarse pass, a full 0.5 m / 5° pass runs before declaring no fit. Clearance accuracy ≈ ±0.25 m.
- **Spare clearance** = distance from the placed footprint (with eaves) to the edge of the buildable area, which
  equals the largest inward buffer of the buildable area that still contains it; the solver keeps the placement
  that maximises it.
- **Rear yard:** front direction = from the nearest road frontage point into the site; the footprint is in the
  rear yard if no part of it is in front of the main house's front-most point along that direction. Unknown
  (blank) when there's no road frontage or no house.
- **Road frontage:** council boundary (which includes shared driveways) within 1.5 m of a Road-zone polygon.
- **Access width:** largest w such that the site's free space (minus all buildings) eroded by w/2 still connects
  the road frontage to the footprint. Capped at 8 m. Fences, trees, retaining walls and decks are not in the
  data, so real access can be narrower.
- **Slope:** gradient magnitude (rise/run) of the 1 m DEM under the footprint; mean and max. 1:12 = 0.083.
- **Hazard distance:** footprint to the nearest flood plain / flood-prone / coastal inundation / overland flow
  path within 200 m (*config*); 200 means "none within 200 m".

## Hand-check
- Auckland GeoMaps has no documented deep-link format, so each row gives the GeoMaps viewer link, the address to
  search, NZTM coordinates for its Locate tool, and a satellite-view link.

## Aerial review (instead of the vision API)
- No API key: per the user's instruction the unclear outlines were classified by Claude (in-session subagents)
  looking at the aerial crops, **only for review sites where a flat fits** (855 outlines on 746 sites). Crops were
  tiled 9 per contact sheet (`data/grannyflat/review_sheets/`). Labels: garage / sleepout / dwelling / other /
  unsure + confidence + note, saved in `reviews/henderson_aerial_review.csv` (committed, auditable) and used by
  `classify` with `decided_by = aerial_review`. Same 0.70 confidence cut-off as the vision model.
- **Status `likely`** (user decision): a garage / sleepout / other label at 0.50–0.69 confidence makes the outline
  `likely_accessory` (1 m clearance, like unknown). A site whose only open question is such an outline gets
  status `likely` (code SECOND_OUTLINE_LIKELY_ACCESSORY) — not pass, not review — to work after Tier 1. Any
  review or fail code outranks it (order fail > review > likely > pass). A dwelling label below 0.70, or
  unsure, stays review.
- Added label **other** (tennis court, pool cover, greenhouse, pergola, open carport, outline with no building):
  classed as `shed` (not a dwelling; obstacle with the 2 m shed clearance; still in coverage). Not removable for
  FITS_IF_GARAGE_REMOVED.
- Unclear outlines on other sites (fails, or review sites where nothing fits) stay `unknown`.

## M4 rents
- Tenancy Services bond data (published quarterly CSV; no scraping), joined by Stats NZ SA2 2018 polygon
  (representative point of the site). Rents looked up once per SA2 for 2-bed and 3-bed with `BondRents` from the
  house + 2 units tool: dwelling type House then ALL; this SA2 latest quarter, else pooled over 4 quarters, else
  pooled with SA2s within 1.5 km (bond-weighted).
- **Pooling threshold raised from 10 to 30 bonds** (= the live filter's default minimum): with 10, half of
  Henderson pooled to 15–18 bonds and would then fail the live 30-bond test. The live filter still applies
  `finance.min_bonds` to the stored bond count, so raising the minimum in the UI still excludes thin figures.
- Every figure in Henderson is pooled (no SA2 has 30 house bonds for a bed count in one quarter). Waiatarua (97
  sites) has no figure; Ranui Domain / Ranui North have no 2-bed figure: shown as "unavailable".
- The bond CSV already downloaded by the house + 2 units tool (`data/bond_quarterly.csv`, Jul–Sep 2026 latest) is
  loaded instead of re-downloading.

## Areas beyond Henderson (`--area`)
- Areas are presets in `config/defaults.yaml` → `areas`. `west_auckland` = the union of the Auckland Council
  local boards **Henderson-Massey, Waitakere Ranges and Whau** (council Local_Board_boundaries layer, field
  BOARD). This is the council's definition of the west, not the old Waitakere City boundary (no Kumeū/Huapai —
  those are Rodney). Each area has its own GeoPackage, checkpoint and outputs, named by area slug.
- Rating sites are taken when their interior point is in the area; the LINZ HTTP cache means sites already
  fetched for Henderson are not fetched again.
- **DEM for large areas:** above 4 DEM tiles the merged-GeoTIFF approach would need several GB of RAM, so the
  1:10000 LiDAR tiles (4.8 × 7.2 km) that hold at least one site are downloaded once to
  `data/grannyflat/dem_tiles/` and placement reads a small window per footprint. Per tile, the first collection
  in `dem_collections` that has it wins (2024 LiDAR first). Windowed reads give identical slopes to the full
  array (checked on 201 Henderson placements).
- The aerial review covers Henderson only (`reviews/{slug}_aerial_review.csv`); in other areas unclear outlines
  stay `unknown` → review SECOND_OUTLINE_REVIEW until reviewed.
- **Placement speed:** hazards are clipped to the site's bounding box (+ OLFP half-width + 5 m) before the union
  (identical results), and the candidate grid widens on big sites so each pass tries at most
  `placement.max_candidates` (1,500) centres. Normal residential sites are unaffected (checked: identical
  output on sampled sites); on very large parcels the reported clearance can be a few tens of cm lower than an
  exhaustive search. 7.7 s → 0.3 s per site on average.
- **Tier 2** (not in the spec; added for the progress counter): `presets.tier2` = pass + a flat fits within the
  standard filters (coverage ≤ 50%), minus Tier 1. Edit the preset to change it.

## Tier 1 (revised by the user, 2026-12-20)
- `presets.tier1`: clearance ≥ 0.5 m, rear yard, coverage ≤ 45%, parcel ≥ 500 m², **mean** slope under the
  footprint ≤ 1:8, hazard distance ≥ 3 m, narrow access allowed (crane). The same preset applies to every area.
- **Crane:** `crane_needed_<product>` = clear access narrower than `finance.crane_below_access_m` (3.5 m);
  `finance.crane_cost` ($4,000) is added to `all_in_cost_<product>` (= unit price + site costs). A site with no
  road frontage on record has no access figure: it is neither Tier 1 nor Tier 2 (a crane needs a road too).
- Leads CSV: `tier` column (tier1 / tier2 / blank), per product `_tier1`, `_crane_needed`, `_all_in_cost`;
  sorted status → tier → lead type → clearance.

## Urban Auckland batch (`python -m gsf.grannyflat.batch`)
- Areas by local board: **North Shore** = Devonport-Takapuna, Kaipātiki, Hibiscus and Bays, Upper Harbour;
  **Central** = Waitematā, Albert-Eden, Puketāpapa, Ōrākei, Maungakiekie-Tāmaki; **East** = Howick;
  **South** = Māngere-Ōtāhuhu, Ōtara-Papatoetoe, Manurewa, Papakura, Franklin. Excluded: Rodney, Waiheke,
  Great Barrier.
- `urban_only`: sites whose interior point is in a rural zone (the zones the rules send to review: "Rural - …"
  and Rural and Coastal Settlement) are dropped at ingest. This is how rural Franklin is excluded (Pukekohe,
  Waiuku, Beachlands etc. stay) and it applies to all four new areas. West Auckland was started before this
  option and keeps its rural sites (they show as review ZONE_RURAL_REVIEW).
- Gulf islands inside mainland board polygons (Rangitoto, Motutapu, Rakino, Motuihe, Browns, Pakatoa, Rotoroa,
  Ponui …) are dropped by council suburb name. Herald Island (causeway, urban) stays.
- The batch runs the areas in order; each finished area's leads CSV is committed and pushed automatically. An
  hourly check-in (`python -m gsf.grannyflat.watchdog`) restarts the batch or the progress counter from cache if
  either has stopped and records it under "Restarts" in PROGRESS.md.

## Tiled council queries
- South Auckland's board union includes all of Franklin, so a single-envelope overland-flow query matched ~471k
  features and ArcGIS rejected the deep result offsets (HTTP 400). Council queries matching more than
  `sources.council_tile_over` features are now split into `sources.council_tile_m` grid tiles (deduped by OBJECTID).
- For `urban_only` areas, tiles more than 250 m from any non-rural zone are skipped. Their sites are dropped by the
  urban filter anyway, and the 250 m margin keeps hazards near the urban edge.

## Geometry repair in placement
- South Auckland hit a GEOS "unable to assign free hole to a shell" error when unioning a site's cut shapes
  (clipped hazards and buffered buildings). Invalid cut shapes are now repaired with make_valid before the union;
  if GEOS still fails, all shapes are snapped to a 1 cm grid and the union is retried. A 1 cm snap has no
  practical effect on setbacks or footprint fits.

## LINZ lookup failures and the full rerun (21 Dec)
- The HTTP response cache opened a new SQLite connection per request and never closed it. Under 12 lookup
  threads this intermittently ran out of file handles ("unable to open database file"), and those per-site
  LINZ lookups were stored as errors: West 30,689, North Shore 13,020, Central 8,938, East 15,022 sites.
  Henderson had none. South also lost 91,767 sites to the LINZ key outage (HTTP 403).
- The per-site stage wrote its layers anyway, so those sites were exported with "title unverified" and no
  building outlines (mostly landing in review). The first West/North Shore/Central/East leads files are superseded.
- Fixes: one reused SQLite connection per thread; the per-site stage now stops without writing when more than
  `sources.max_lookup_error_share` of lookups fail (the address stage already did this; both now use the config value).
- All five areas were reset to their council layers and rerun. Successful LINZ responses come from the cache;
  failed ones are not cached, so only those were fetched again.
- Leads CSVs larger than `storage.publish_max_mb` are committed gzipped (`<slug>_leads.csv.gz`), since GitHub
  rejects files over 100 MB.

## Granny-flat exemption: 2 m from every building (21 Dec 2026)
- User rule: the flat must be at least 2 m from the main house and any other building, and 2 m from every legal
  boundary. Boundary (2.0 m from the LINZ parcel) and dwelling separation (2.0 m) already held. The
  check found Tier 1/Tier 2 fits closer than 2 m to garages (1 m clearance) and sheds (unbuffered): Tier 1 525,
  Tier 2 735 sites across Henderson + 5 areas. `accessory_clearance_m` raised 1.0 → 2.0 and a new
  `shed_clearance_m` 2.0 added; placement and export re-run for every area.
- Distances are measured from the footprint **including** the 0.6 m eave allowance (eave line), so walls end up
  at least 2.6 m from any outline. Whether 2 m applies to the eave line or the wall line is the user's call;
  the eave allowance was not changed.
- "Other" outlines classed as shed (court, pergola, pool cover, open carport) also get the 2 m clearance —
  conservative.
- Buffers are polygonised arcs, so measured gaps can be a few millimetres under 2.000 m (min seen 1.9977 m).
- Tier 1 "clearance ≥ 0.5 m" is spare room beyond all of the above: the distance from the footprint + eaves to
  the nearest edge of the buildable area.

## 3-bed at 65 m² and council contributions (24 Dec 2026)

- **3-bed = 65 m² gross floor area measured outside the walls: one 6.0 × 10.8 m plan (64.8 m²)**, to stay in
  Auckland's small ancillary dwelling (≤ 65 m²) contributions category. It replaces the earlier 70 m² 3-bed and its
  three alternative shapes (7.0 × 10.0, 8.0 × 8.75, 6.0 × 11.7). Eaves are still added by `placement.eave_allowance_m`.
- **Coverage allowance for the 3-bed: 74 m²**, scaled from the earlier 80 m² for 70 m² (same ratio). The 2-bed's
  64 m² is unchanged and always smaller, so no site's rules-stage status depends on this number.
- **Only the 3-bed was re-placed** (`run place --products 3bed`). Every 2-bed result is kept from the previous run;
  the previous checkpoint is kept as `<area>_place_pre_3bed.jsonl`.
- **Combined list** (`python -m gsf.grannyflat.combine`): duplicates are resolved before the tier filter, and the
  first area in `combine.areas` wins (Henderson, whose building classes were hand-checked).
- **Investment Priority Area tag is provisional.** Auckland Council's website refuses automated downloads, so the
  Contributions Policy 2025 funding-area maps couldn't be fetched, and the council publishes no GIS layer of them.
  Until a boundary file is supplied (`contributions.ipa_file`), sites are tagged from the council's open-data Future
  Development Strategy joint spatial priority areas (Mt Roskill, Tāmaki, Māngere, Drury, Red Hills, Westgate).
  Those name the same places as the policy's priority areas but are smaller planning boundaries, so some sites in a
  priority funding area may be tagged as normal. Whenuapai (Inner Northwest) has no polygon in that layer.
- The `3bed_all_in_cost` / `2bed_all_in_cost` columns in the leads CSVs are unit price + site costs only.
  HQ computes the full all-in cost, including council and Watercare charges, from its own Settings.

## Why Tier 2 (29 Dec 2026)
- `hq/scripts/why_tier2.py` checks each Tier 2 site against `presets.tier1` in this order: spare room (clearance),
  coverage, section size, mean slope, hazard distance, rear yard, road access. A missing figure counts as a fail,
  as in `tiers.py meets()`. Each product that fits is checked; the product with the fewest fails is reported
  (tie: 3-bed). Stored in HQ as `sites.t2_reason` (first failed rule) and `sites.t2_fail_count`.
- Check: every Tier 1 site fails 0 rules and every Tier 2 site fails at least 1 (both hold on the 43,819 sites).
