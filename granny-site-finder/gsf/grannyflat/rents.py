"""M4 rent join: every site -> its Stats NZ SA2 (2018) area -> Tenancy Services bond rents for 2-bed and 3-bed.

Reuses gsf.lookups.rents.BondRents (pooling and fallbacks unchanged): per dwelling type (House, then ALL),
(1) this SA2's latest quarter, (2) this SA2 pooled over the last N quarters, (3) SA2s within the neighbour radius
pooled over N quarters; a cell counts once it has >= pool_min_bonds bonds. Per site we store lower quartile,
median, upper quartile, the bond count behind them and a source label. The minimum-bonds test
(finance.min_bonds) is applied later, in the live filter, not here.
"""
from __future__ import annotations

import os

import geopandas as gpd
import pandas as pd

from ..lookups.http import HttpClient
from ..lookups.rents import BondRents
from ..scan import log
from .config import area_slug

BEDS = {"2bed": 2, "3bed": 3}


def _gpkg(cfg):
    return os.path.join(cfg["storage"]["dir"], f"{area_slug(cfg)}.gpkg")


def sa2_polygons(cfg: dict, http: HttpClient, area_geom) -> gpd.GeoDataFrame:
    """SA2 2018 polygons intersecting the area (NZTM), cached via the HTTP cache."""
    from .ingest import esri_polygon
    r = cfg["rents"]
    minx, miny, maxx, maxy = area_geom.buffer(100).bounds
    params = {"f": "json", "where": "1=1", "geometry": f"{minx},{miny},{maxx},{maxy}", "geometryType": "esriGeometryEnvelope",
              "inSR": 2193, "outSR": 2193, "spatialRel": "esriSpatialRelIntersects",
              "outFields": f"{r['sa2_code_field']},{r['sa2_name_field']}", "returnGeometry": "true"}
    data = http.request_json("POST", r["sa2_layer"] + "/query", params, cache_days=r["cache_days"])
    rows, geoms = [], []
    for f in data.get("features", []):
        g = esri_polygon(f["geometry"]["rings"])
        if g is None or g.is_empty:
            continue
        a = f["attributes"]
        rows.append({"sa2_code": str(a[r["sa2_code_field"]]), "sa2_name": a[r["sa2_name_field"]]})
        geoms.append(g)
    return gpd.GeoDataFrame(rows, geometry=geoms, crs=2193)


def bond_rents(cfg: dict, http: HttpClient) -> BondRents:
    """BondRents on the scanner's state DB. Loads the bond CSV already on disk if present (never re-downloads it
    while it is younger than cache_days); otherwise downloads it."""
    r = cfg["rents"]
    br = BondRents(http, {"rents": {**r, "min_bonds": r["pool_min_bonds"]}}, os.path.join(cfg["storage"]["dir"], "state.sqlite"))
    with br._db() as c:
        n = c.execute("SELECT COUNT(*) FROM bond_rents").fetchone()[0]
    local = r.get("bond_csv_local")
    if n == 0 and local and os.path.exists(local):
        loaded = br.load_csv(local, f"{local} (cached copy of {r['bond_csv_url']})")
        log(f"  bond data: {loaded:,} rows from {local}")
    else:
        br.ensure_loaded()
    return br


def run_rents(cfg: dict) -> gpd.GeoDataFrame:
    log(f"M4 rent join: {cfg['area']['name']}")
    r = cfg["rents"]
    http = HttpClient(os.path.join(cfg["storage"]["dir"], "http_cache.sqlite"), timeout_s=60, retries=4)
    gp = _gpkg(cfg)
    sites = gpd.read_file(gp, layer="sites")
    area = gpd.read_file(gp, layer="area").geometry.union_all()
    sa2 = sa2_polygons(cfg, http, area)
    log(f"  {len(sa2)} SA2 areas intersect {cfg['area']['name']}")
    pts = sites[["site_id", "geometry"]].copy()
    pts["geometry"] = pts.geometry.representative_point()
    j = gpd.sjoin(pts, sa2, predicate="within", how="left").drop_duplicates("site_id")
    br = bond_rents(cfg, http)

    per_sa2 = {}
    for code, grp in sa2.groupby("sa2_code"):
        g = grp.geometry.iloc[0]
        c = g.representative_point()
        near = sa2[sa2.geometry.distance(c) <= r["neighbour_radius_m"]]["sa2_code"].tolist() if r["neighbour_radius_m"] else []
        row = {}
        for key, beds in BEDS.items():
            res = br.lookup(code, grp["sa2_name"].iloc[0], beds, r["dwelling_types"], "median", neighbours=near)
            if res.ok:
                src = f"{'pooled: ' if res.note == 'pooled' else ''}{res.dwelling_type} {beds}-bed, {res.sa2_name or code}, {res.period}"
            else:
                src = f"unavailable: {res.note}"
            row.update({f"rent_{key}_lq": res.lq, f"rent_{key}_median": res.med, f"rent_{key}_uq": res.uq,
                        f"bonds_{key}": res.bonds, f"rent_{key}_source": src,
                        f"rent_{key}_pooled": res.note == "pooled"})
        per_sa2[code] = row

    out_rows = []
    for s in j.itertuples():
        code = s.sa2_code if isinstance(s.sa2_code, str) else None
        base = {"site_id": s.site_id, "sa2_code": code, "sa2_name": s.sa2_name if code else None}
        if code and code in per_sa2:
            base.update(per_sa2[code])
        else:
            for key in BEDS:
                base.update({f"rent_{key}_lq": None, f"rent_{key}_median": None, f"rent_{key}_uq": None,
                             f"bonds_{key}": None, f"rent_{key}_source": "unavailable: site not in any SA2",
                             f"rent_{key}_pooled": False})
        out_rows.append(base)
    out = pd.DataFrame(out_rows)
    gpd.GeoDataFrame(out, geometry=sites.set_index("site_id").loc[out["site_id"]].geometry.values, crs=2193).to_file(
        gp, layer="rents", driver="GPKG")
    sa2.to_file(gp, layer="sa2", driver="GPKG")

    print(f"\n{cfg['area']['name']} rents by SA2 (weekly, House where available):")
    show = pd.DataFrame([{"sa2": f"{c} {sa2[sa2.sa2_code == c].sa2_name.iloc[0]}", "sites": int((j.sa2_code == c).sum()),
                          **{k: v for k, v in row.items() if not k.endswith("_pooled")}} for c, row in per_sa2.items()])
    show = show[show["sites"] > 0].sort_values("sites", ascending=False)
    cols = ["sa2", "sites", "rent_2bed_lq", "rent_2bed_median", "bonds_2bed", "rent_3bed_lq", "rent_3bed_median", "bonds_3bed"]
    print(show[cols].to_string(index=False))
    mb = cfg["finance"]["min_bonds"]
    for key in BEDS:
        ok = (out[f"bonds_{key}"].fillna(0) >= mb).sum()
        print(f"  {key}: rent found for {out[f'rent_{key}_median'].notna().sum():,} sites; "
              f"{ok:,} have >= {mb} bonds (live-filter minimum); pooled for {int(out[f'rent_{key}_pooled'].sum()):,}")
    log("  wrote layers 'rents', 'sa2'")
    return out


def rent_used(row: dict, product_key: str, cfg_fin: dict) -> tuple[float | None, str]:
    """Rent for the live filter: basis (lq / median / uq) x (1 + adjustment), or None with the reason when the
    bond count is below the minimum. Pure; used by the deal filter."""
    basis = {"lower_quartile": "lq", "median": "median", "upper_quartile": "uq"}[cfg_fin["rent_basis"]]
    bonds = row.get(f"bonds_{product_key}")
    v = row.get(f"rent_{product_key}_{basis}")
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return None, "no rent figure"
    if bonds is None or (isinstance(bonds, float) and pd.isna(bonds)) or bonds < cfg_fin["min_bonds"]:
        return None, f"only {0 if bonds is None or pd.isna(bonds) else int(bonds)} bonds (< {cfg_fin['min_bonds']})"
    return round(float(v) * (1 + cfg_fin["rent_adjustment"]), 2), "ok"
