"""Export per-site plan geometry for HQ from the granny-site-finder GeoPackages.

Run from granny-site-finder/:  python3 ../hq/scripts/export_plans.py
Writes ../hq/data/plans.jsonl.gz, one line per Tier 1 / Tier 2 site in output/auckland_tier1_tier2_deduped.csv:
  {"site_id", "parcel": [[x,y],...], "setback": [[[x,y],...],...], "buildings": [{"cls","ring"}],
   "fp3": ring|null, "fp3_eaves": ring|null, "fp2": ..., "fp2_eaves": ...}
Coordinates are NZTM metres relative to the parcel centroid (x east, y north), 0.1 m precision.
NZTM grid north is within ~1-2 degrees of true north across Auckland, so plans are drawn north-up.
"""
import gzip, json, sys
import geopandas as gpd, pandas as pd, shapely
from shapely.geometry import Polygon, MultiPolygon

SLUGS = {"Henderson": "henderson", "West Auckland": "west_auckland", "North Shore": "north_shore",
         "Central": "central_auckland", "East": "east_auckland", "South": "south_auckland"}
SETBACK, EAVE = 2.0, 0.6
leads = pd.read_csv("output/auckland_tier1_tier2_deduped.csv", usecols=["site_id", "area"], dtype={"site_id": str})
out = gzip.open("../hq/data/plans.jsonl.gz", "wt")


def ring(g, ox, oy):
    if g is None or g.is_empty:
        return None
    if isinstance(g, MultiPolygon):
        g = max(g.geoms, key=lambda p: p.area)
    return [[round(x - ox, 1), round(y - oy, 1)] for x, y in g.exterior.coords]


def rings(g, ox, oy):
    if g is None or g.is_empty:
        return []
    parts = g.geoms if hasattr(g, "geoms") else [g]
    return [ring(p, ox, oy) for p in parts if isinstance(p, Polygon) and p.area > 0.5]


n = 0
for area, slug in SLUGS.items():
    ids = set(leads.site_id[leads.area == area])
    g = f"data/grannyflat/{slug}.gpkg"
    sites = gpd.read_file(g, layer="sites", columns=["site_id"]); sites["site_id"] = sites.site_id.astype(str)
    sites = sites[sites.site_id.isin(ids)].set_index("site_id")
    bc = gpd.read_file(g, layer="building_class", columns=["site_id", "cls"]); bc["site_id"] = bc.site_id.astype(str)
    bc = bc[bc.site_id.isin(ids)]
    pl = gpd.read_file(g, layer="placements", columns=["site_id", "product"]); pl["site_id"] = pl.site_id.astype(str)
    pl = pl[pl.site_id.isin(ids)]
    bmap = {k: v for k, v in bc.groupby("site_id")}
    pmap = {(r.site_id, r.product): r.geometry for r in pl.itertuples()}
    for sid, row in sites.iterrows():
        parcel = row.geometry
        if isinstance(parcel, MultiPolygon):
            parcel = max(parcel.geoms, key=lambda p: p.area)
        c = parcel.centroid
        ox, oy = round(c.x, 1), round(c.y, 1)
        rec = {"site_id": sid, "parcel": ring(parcel, ox, oy),
               "setback": rings(parcel.buffer(-SETBACK, join_style="mitre"), ox, oy),
               "buildings": [{"cls": b.cls, "ring": ring(b.geometry, ox, oy)} for b in bmap.get(sid, pd.DataFrame()).itertuples()]
               if sid in bmap else []}
        for k, key in (("fp3", "3bed"), ("fp2", "2bed")):
            fp = pmap.get((sid, key))
            rec[f"{k}_eaves"] = ring(fp, ox, oy)
            rec[k] = ring(fp.buffer(-EAVE, join_style="mitre"), ox, oy) if fp is not None else None
        out.write(json.dumps(rec, separators=(",", ":")) + "\n")
        n += 1
    print(area, len(sites), file=sys.stderr)
out.close()
print("plans:", n, "of", len(leads), file=sys.stderr)
