"""Combine every area's leads into one Auckland-wide Tier 1 + Tier 2 list, each site once, tagged with the
Investment Priority Area used for council development contributions.

  python -m gsf.grannyflat.combine

Duplicates (a site in two areas, e.g. Henderson inside West Auckland) keep the row from the area listed first in
combine.areas, decided before the tier filter (so Henderson's verdict stands even when the site isn't a lead there). Rows are sorted tier, area, rank. Columns: area + every leads column + ipa, ipa_area, ipa_source.
"""
from __future__ import annotations

import json
import os
import sys

import geopandas as gpd
import pandas as pd
import requests

from ..scan import log
from .config import area_slug, load


def ipa_areas(cfg: dict) -> tuple[gpd.GeoDataFrame, str]:
    """Investment Priority Area polygons (EPSG:2193) with a `name` column, and the source label."""
    c = cfg["contributions"]
    if c.get("ipa_file"):
        g = gpd.read_file(c["ipa_file"]).to_crs(2193)
        return g.rename(columns={c["ipa_file_name_field"]: "name"})[["name", "geometry"]], c["ipa_file_source"]
    cache = c["ipa_cache"]
    if not os.path.exists(cache):
        r = requests.get(c["ipa_layer"] + "/query", params={"where": "1=1", "outFields": c["ipa_layer_name_field"],
                                                          "outSR": 4326, "f": "geojson"}, timeout=120)
        r.raise_for_status()
        os.makedirs(os.path.dirname(cache) or ".", exist_ok=True)
        with open(cache, "w") as fh:
            json.dump(r.json(), fh)
        log(f"  downloaded IPA layer -> {cache}")
    g = gpd.read_file(cache).to_crs(2193).rename(columns={c["ipa_layer_name_field"]: "name"})
    g = g[g["name"].isin(c["ipa_layer_names"])]
    g = g.dissolve(by="name", as_index=False)[["name", "geometry"]]
    return g, c["ipa_layer_source"]


def tag_ipa(df: pd.DataFrame, areas: gpd.GeoDataFrame, source: str) -> pd.DataFrame:
    """ipa = the site's point (nztm_x/nztm_y) falls inside an Investment Priority Area."""
    pts = gpd.GeoDataFrame(df[["site_id"]].copy(), geometry=gpd.points_from_xy(df["nztm_x"], df["nztm_y"]), crs=2193)
    hit = gpd.sjoin(pts, areas, how="left", predicate="within").drop_duplicates("site_id").set_index("site_id")["name"]
    out = df.copy()
    out["ipa_area"] = out["site_id"].map(hit).fillna("")
    out["ipa"] = out["ipa_area"] != ""
    out["ipa_source"] = source
    return out


def combine(cfg: dict) -> pd.DataFrame:
    c = cfg["combine"]
    frames = []
    for key in c["areas"]:
        acfg = load(area=key)
        path = os.path.join("output", f"{area_slug(acfg)}_leads.csv")
        if not os.path.exists(path) and os.path.exists(path + ".gz"):
            path += ".gz"
        d = pd.read_csv(path, low_memory=False, dtype={"site_id": str})
        d.insert(0, "area", c["labels"][key])
        frames.append(d)
        log(f"  {c['labels'][key]}: " + ", ".join(f"{t} {int((d['tier'] == t).sum()):,}" for t in c["tiers"]))
    all_ = pd.concat(frames, ignore_index=True)
    n = len(all_)
    # dedupe before the tier filter: the first area's verdict on a site wins, even when it isn't a lead there
    all_ = all_.drop_duplicates("site_id", keep="first")
    log(f"  {n:,} rows, {n - len(all_):,} duplicates dropped, {len(all_):,} unique sites")
    all_ = all_[all_["tier"].isin(c["tiers"])]
    tier_order = {t: i for i, t in enumerate(c["tiers"])}
    all_ = all_.sort_values(["tier", "area", "rank"], key=lambda s: s.map(tier_order) if s.name == "tier" else s, kind="stable")
    areas, source = ipa_areas(cfg)
    all_ = tag_ipa(all_, areas, source)
    all_.to_csv(c["out"], index=False)
    log(f"wrote {c['out']}: " + ", ".join(f"{t} {int((all_['tier'] == t).sum()):,}" for t in c["tiers"])
        + f"; Investment Priority Area {int(all_['ipa'].sum()):,} ({source.split(':')[0]})")
    return all_


if __name__ == "__main__":
    combine(load())
    sys.exit(0)
