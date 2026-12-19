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
- **Dwelling count (revised after hand-check 1, user decision):** main house = the largest outline. Every
  other outline: < 15 m² shed; 15–60 m² accessory (garage/sleepout, not a dwelling); 60–90 m² possible second
  dwelling → review (`SECOND_OUTLINE_REVIEW`); ≥ 90 m² existing second dwelling → fail
  (`EXISTING_SECOND_DWELLING`). All thresholds in *config*. Boundaries: 60 m² counts as a possible second
  dwelling, 90 m² as a second dwelling.
- **Main house minimum (my assumption):** the largest outline must be ≥ 60 m² (`main_house_min_m2`, *config*)
  to count as the main house, i.e. bigger than the accessory band. No outline, or largest < 60 m² →
  review (`NO_MAIN_OUTLINE`: vacant, new build not yet in LINZ, or outline missing). Previously this was 40 m²
  and could fail; it is now always review.
- **Coverage after the flat** = (all building outlines, sheds included + roof allowance) ÷ site area; limit 50 %
  (*config*). The rule passes if at least one product is within the limit. Outlines are roof plan, which
  slightly overstates footprint where eaves overhang.
- **Overlays:** any intersection with the site triggers review (not just the building area).

## M3 placement
- Buildable area = site eroded 2.0 m (*config*, mitred corners) − main house and any 60 m²+ second outline
  grown 2.0 m − accessory outlines (15–60 m²) grown 1.0 m (*config*, user decision) − sheds (< 15 m²)
  unbuffered − hazard polygons − overland flow path lines grown 1.0 m each side (*config*; lines have no width
  in the data).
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
