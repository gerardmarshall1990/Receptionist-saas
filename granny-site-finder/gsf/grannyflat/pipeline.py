"""M2 rules, M3 placement + metrics, hand-check pack. Reads/writes the area GeoPackage."""
from __future__ import annotations

import json
import os
from collections import Counter
from multiprocessing import get_context

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
from shapely import STRtree
from shapely.geometry import Point
from shapely import wkt as shp_wkt
from shapely.ops import nearest_points, unary_union

from ..scan import log
from .config import area_slug
from .placement import access_width, buildable_area, place, rear_yard, slope_under
from .classify import road_frontage
from .rules import coverage_rule, describe_classes, dwelling_rule, overlay_rule, site_status, title_rule, zone_rule

ROAD, WATER = 27, 25


def _gpkg(cfg):
    return os.path.join(cfg["storage"]["dir"], f"{area_slug(cfg)}.gpkg")


def _read(cfg, layer):
    return gpd.read_file(_gpkg(cfg), layer=layer)


def _zone_names(cfg) -> dict:
    url = f"{cfg['sources']['council_base']}/{cfg['sources']['council_layers']['zone']}/FeatureServer/0"
    meta = requests.get(url, params={"f": "json"}, timeout=60).json()
    f = next(f for f in meta["fields"] if f["name"] == "ZONE")
    return {c["code"]: c["name"] for c in f["domain"]["codedValues"]}


def _overlay_label(row) -> str:
    bits = [row.get("NAME"), f"Sched {row['SCHEDULE']}" if row.get("SCHEDULE") else None]
    return ", ".join(str(b) for b in bits if b and str(b) != "None") or ""


# ------------------------------------------------------------------------------------------------ M2 ---
def run_rules(cfg: dict) -> gpd.GeoDataFrame:
    log(f"M2 rules: {cfg['area']['name']}")
    sites = _read(cfg, "sites")
    bld = _read(cfg, "buildings")
    zones = _read(cfg, "zone")
    names = _zone_names(cfg)
    zones = zones[~zones["ZONE"].isin([ROAD, WATER])].copy()
    zones["zone_name"] = zones["ZONE"].map(names)

    # zone = largest overlap with an operative zone polygon
    inter = gpd.overlay(sites[["site_id", "geometry"]], zones[["zone_name", "geometry"]], how="intersection", keep_geom_type=True)
    inter["a"] = inter.area
    inter = inter.sort_values("a", ascending=False)
    zone_of = inter.drop_duplicates("site_id").set_index("site_id")["zone_name"]
    share = (inter.groupby(["site_id", "zone_name"])["a"].sum() / inter.groupby("site_id")["a"].sum()).groupby("site_id").max()

    areas_by_site = bld.groupby("site_id")["area_m2"].apply(list).to_dict()
    bc = _read(cfg, "building_class")
    classes_by_site = {sid: list(zip(g["cls"], g["area_m2"])) for sid, g in bc.groupby("site_id")}
    try:
        n_addr = _read(cfg, "addresses").groupby("site_id")["address_id"].nunique().to_dict()
    except Exception:  # noqa: BLE001
        n_addr = {}

    overlay_hits = {}
    for key in cfg["rules"]["review_overlays"]:
        try:
            ov = _read(cfg, key)
        except Exception:  # noqa: BLE001
            continue
        if ov.empty:
            continue
        j = gpd.sjoin(sites[["site_id", "geometry"]], ov, predicate="intersects", how="inner")
        for sid, grp in j.groupby("site_id"):
            overlay_hits.setdefault(sid, {})[key] = sorted({_overlay_label(r) for r in grp.to_dict("records")} - {""}) or [key]

    rows = []
    for s in sites.itertuples():
        outl = areas_by_site.get(s.site_id, [])
        rz = zone_rule(zone_of.get(s.site_id), cfg)
        rt = title_rule(s.title_type, s.title_status)
        rd = dwelling_rule(classes_by_site.get(s.site_id, []), int(n_addr.get(s.site_id, 0)), cfg)
        rc, cov = coverage_rule(outl, s.site_area_m2, cfg)
        ro = overlay_rule(overlay_hits.get(s.site_id, {}), cfg)
        res = [rz, rt, rd, rc, ro]
        rows.append({"site_id": s.site_id, "zone": zone_of.get(s.site_id), "zone_share": round(float(share.get(s.site_id, 0)), 3),
                     "status": site_status(res),
                     "reason_codes": "|".join(r.code for r in res if r.status != "pass"),
                     "reasons": "; ".join(f"{r.rule}: {r.reason}" for r in res if r.status != "pass"),
                     "rules_json": json.dumps([r.to_dict() for r in res]),
                     **{f"rule_{r.rule}": r.status for r in res},
                     "outlines_n": len(outl), "outlines_m2": round(sum(outl), 1),
                     "n_addresses": int(n_addr.get(s.site_id, 0)),
                     "outline_classes": describe_classes(classes_by_site.get(s.site_id, [])),
                     **{f"coverage_{k}": round(v, 4) for k, v in cov.items()}})
    out = sites.merge(pd.DataFrame(rows), on="site_id")
    out.to_file(_gpkg(cfg), layer="rules", driver="GPKG")

    c = Counter(out["status"])
    print(f"\n{cfg['area']['name']}: {len(out):,} sites  pass {c['pass']:,} | review {c['review']:,} | fail {c['fail']:,}")
    by = Counter()
    for codes, st in zip(out["reason_codes"], out["status"]):
        for code in filter(None, (codes or "").split("|")):
            by[(st, code)] += 1
    print("\nReason codes (site status -> code: count):")
    for (st, code), n in sorted(by.items(), key=lambda kv: (kv[0][0], -kv[1])):
        print(f"  {st:6} {code:28} {n:,}")
    return out


# ------------------------------------------------------------------------------------------------ M3 ---
_G: dict = {}


def _init(cfg):
    import rasterio
    _G["cfg"] = cfg
    haz, olfp = [], []
    for k in cfg["placement"]["hazard_layers"]:
        try:
            g = _read(cfg, k)
        except Exception:  # noqa: BLE001
            continue
        geoms = [x for x in g.geometry if x is not None and not x.is_empty]
        haz += geoms
        if k == "overland_flow_path":
            olfp += geoms
    _G["haz"] = haz
    _G["haz_tree"] = STRtree(haz) if haz else None
    _G["olfp"] = olfp
    _G["olfp_tree"] = STRtree(olfp) if olfp else None
    zones = _read(cfg, "zone")
    roads = [g for g in zones[zones["ZONE"] == ROAD].geometry]
    _G["roads"], _G["road_tree"] = roads, STRtree(roads)
    bc = _read(cfg, "building_class")
    _G["bld"] = {sid: list(zip(grp.geometry, grp["cls"])) for sid, grp in bc.groupby("site_id")}
    _G["dem"] = DemReader(cfg)


class DemReader:
    """Windowed DEM reads: one merged GeoTIFF (<slug>_dem.tif) or a set of local 1:10000 tiles
    (<slug>_dem_tiles.json, large areas). Datasets open lazily, once per worker process."""

    def __init__(self, cfg: dict):
        d, slug = cfg["storage"]["dir"], area_slug(cfg)
        tif, index = os.path.join(d, f"{slug}_dem.tif"), os.path.join(d, f"{slug}_dem_tiles.json")
        if os.path.exists(tif):
            self.tiles = [{"path": tif, "bounds": None}]
        else:
            with open(index) as fh:
                self.tiles = json.load(fh)["tiles"]
        self._open: dict = {}

    def _ds(self, path):
        import rasterio
        if path not in self._open:
            self._open[path] = rasterio.open(path)
        return self._open[path]

    def window(self, bounds):
        """(array, transform, nodata) covering `bounds`; nodata where no tile has data."""
        from rasterio.merge import merge
        from rasterio.windows import from_bounds
        minx, miny, maxx, maxy = bounds
        hit = [t for t in self.tiles if t["bounds"] is None or
               (t["bounds"][0] < maxx and t["bounds"][2] > minx and t["bounds"][1] < maxy and t["bounds"][3] > miny)]
        if not hit:
            return np.full((1, 1), -9999.0), None, -9999.0
        if len(hit) == 1:
            ds = self._ds(hit[0]["path"])
            win = from_bounds(minx, miny, maxx, maxy, transform=ds.transform).round_offsets().round_lengths()
            nd = ds.nodata if ds.nodata is not None else -9999.0
            arr = ds.read(1, window=win, boundless=True, fill_value=nd)
            return arr, ds.window_transform(win), nd
        arr, t = merge([self._ds(h["path"]) for h in hit], bounds=bounds, nodata=-9999.0)
        return arr[0], t, -9999.0


def _place_one(rec):
    cfg = _G["cfg"]
    pc, r = cfg["placement"], cfg["rules"]
    site = shp_wkt.loads(rec["wkt"])
    council = shp_wkt.loads(rec["council_wkt"])
    blds_c = _G["bld"].get(rec["site_id"], [])
    blds = [g for g, _ in blds_c]
    dwellings = [g for g, c in blds_c if c in ("main_house", "second_dwelling")]           # 2 m separation
    accessories = [g for g, c in blds_c if c in ("garage", "sleepout", "unknown", "likely_accessory")]  # accessory_clearance_m
    removable = [g for g, c in blds_c if c in ("garage", "sleepout")]
    sheds = [g for g, c in blds_c if c == "shed"]                                          # shed_clearance_m
    house = next((g for g, c in blds_c if c == "main_house"), None)
    haz_near = []
    if _G["haz_tree"] is not None:
        haz_near = [_G["haz"][i] for i in _G["haz_tree"].query(site.buffer(5))]
    b = buildable_area(site, dwellings, sheds, haz_near, cfg, accessories=accessories)
    b_nogarage = None
    if removable:
        keep = [g for g, c in blds_c if c in ("unknown", "likely_accessory")]
        b_nogarage = buildable_area(site, dwellings, sheds, haz_near, cfg, accessories=keep)

    # road frontage: council boundary (includes shared driveways) next to a Road-zone polygon
    lot = council.union(site)
    frontage = road_frontage(site, council, _G["roads"], _G["road_tree"], pc["road_frontage_tolerance_m"])
    front_pt = nearest_points(frontage, site.representative_point())[0] if frontage is not None else None
    free = lot.difference(unary_union(blds)) if blds else lot

    out = {"site_id": rec["site_id"], "buildable_m2": round(b.area, 1) if not b.is_empty else 0.0,
           "has_frontage": frontage is not None}
    polys = []
    only = cfg["placement"].get("only_products") or list(cfg["products"])
    for key, prod in cfg["products"].items():
        if key not in only:
            continue
        pl = place(b, prod["footprints"], cfg)
        d = {f"fits_{key}": pl.fits, f"fits_nogarage_{key}": pl.fits}
        if not pl.fits and b_nogarage is not None:
            d[f"fits_nogarage_{key}"] = place(b_nogarage, prod["footprints"], cfg).fits
        if pl.fits:
            fp = pl.polygon
            ms, mx = slope_under(fp, *_G["dem"].window(fp.buffer(4).bounds))
            hd = None
            if _G["haz_tree"] is not None:
                idx = _G["haz_tree"].query(fp.buffer(pc["hazard_search_m"]))
                if len(idx):
                    hd = round(min(fp.distance(_G["haz"][i]) for i in idx), 1)
            od = None
            if _G["olfp_tree"] is not None:
                idx = _G["olfp_tree"].query(fp.buffer(pc["hazard_search_m"]))
                if len(idx):
                    od = round(min(fp.distance(_G["olfp"][i]) for i in idx), 1)
            d.update({f"olfp_dist_{key}": od if od is not None else float(pc["hazard_search_m"]),
                      f"footprint_{key}": f"{pl.footprint[0]}x{pl.footprint[1]}", f"rotation_{key}": pl.rotation,
                      f"centroid_x_{key}": round(pl.centroid[0], 2), f"centroid_y_{key}": round(pl.centroid[1], 2),
                      f"clearance_{key}": pl.clearance,
                      f"rear_yard_{key}": rear_yard(fp, house, front_pt, site),
                      f"slope_mean_{key}": ms, f"slope_max_{key}": mx,
                      f"access_{key}": access_width(free, frontage, fp, pc["access_max_m"]),
                      f"hazard_dist_{key}": hd if hd is not None else float(pc["hazard_search_m"])})
            polys.append({"site_id": rec["site_id"], "product": key, "label": prod["label"], "wkt": fp.wkt})
        out.update(d)
    return out, polys


def run_place(cfg: dict, workers: int = 4, limit: int = 0, products: list[str] | None = None) -> gpd.GeoDataFrame:
    """products: re-place only these products and keep every other product's saved result from the main checkpoint
    (e.g. after a footprint change to one product). The old checkpoint is kept as <slug>_place_pre_<products>.jsonl."""
    log(f"M3 placement: {cfg['area']['name']}" + (f" (only {', '.join(products)})" if products else ""))
    rules = _read(cfg, "rules")
    todo = rules[rules["status"] != "fail"]
    if limit:
        todo = todo.head(limit)
    recs = [{"site_id": r.site_id, "wkt": r.geometry.wkt, "council_wkt": r.council_wkt} for r in todo.itertuples()]
    # resumable: every placed site is appended to a .jsonl checkpoint
    ckpt = os.path.join(cfg["storage"]["dir"], f"{area_slug(cfg)}_place{'_lim' if limit else ''}.jsonl")
    main_ckpt = ckpt
    if products:
        bad = [k for k in products if k not in cfg["products"]]
        if bad:
            raise ValueError(f"unknown products {bad}")
        cfg = {**cfg, "placement": {**cfg["placement"], "only_products": list(products)}}
        ckpt = main_ckpt.replace(".jsonl", f"_only_{'_'.join(products)}.jsonl")
    results, polys, done = [], [], set()
    if os.path.exists(ckpt):
        with open(ckpt) as fh:
            for line in fh:
                try:
                    res_, pl_ = json.loads(line)
                except ValueError:
                    continue
                results.append(res_)
                polys.extend(pl_)
                done.add(res_["site_id"])
    recs = [r for r in recs if r["site_id"] not in done]
    log(f"  {len(todo):,} pass/review sites ({len(rules) - len(rules[rules['status'] != 'fail']):,} failed M2); "
        f"{len(done):,} already placed, {len(recs):,} to go")
    ctx = get_context("fork")
    with open(ckpt, "a") as fh, ctx.Pool(min(workers, os.cpu_count() or 1), initializer=_init, initargs=(cfg,)) as pool:
        for i, (res_, pl_) in enumerate(pool.imap_unordered(_place_one, recs, chunksize=20)):
            res_ = {k: (v.item() if hasattr(v, "item") else v) for k, v in res_.items()}
            fh.write(json.dumps([res_, pl_]) + "\n")
            fh.flush()
            results.append(res_)
            polys.extend(pl_)
            if i % 500 == 0:
                log(f"  placed {i:,}/{len(recs):,}")
    if products:
        results, polys = _merge_products(main_ckpt, results, polys, products)
    res = pd.DataFrame(results)
    out = rules.merge(res, on="site_id", how="left")
    for key in cfg["products"]:
        for col in (f"fits_{key}", f"fits_nogarage_{key}"):
            out[col] = out[col].fillna(False).astype(bool) if col in out else False
    out = apply_olfp_near(out, cfg)
    out = apply_lead_type(out, cfg)
    out.to_file(_gpkg(cfg), layer="results", driver="GPKG")
    if polys:
        pg = gpd.GeoDataFrame(polys, geometry=gpd.GeoSeries.from_wkt([p["wkt"] for p in polys]), crs=2193).drop(columns="wkt")
        pg.to_file(_gpkg(cfg), layer="placements", driver="GPKG")
    csv = os.path.join(cfg["storage"]["dir"], f"{area_slug(cfg)}_results.csv")
    out.drop(columns=["geometry", "council_wkt", "rules_json"]).to_csv(csv, index=False)

    print(f"\n{cfg['area']['name']} placement:")
    for st in ("pass", "likely", "review"):
        sub = out[out["status"] == st]
        print(f"  {st:6} {len(sub):,} sites: " + ", ".join(
            f"{cfg['products'][k]['label']} fits {int(sub[f'fits_{k}'].sum()):,}" for k in cfg["products"]))
    either = out[(out["status"] == "pass") & out[[f"fits_{k}" for k in cfg["products"]]].any(axis=1)]
    print(f"  PASS + at least one product fits: {len(either):,}")
    print("  lead type (pass/review sites): " + ", ".join(
        f"{k} {v:,}" for k, v in out.loc[out["status"] != "fail", "lead_type"].value_counts().items()))
    log(f"  wrote layer 'results', 'placements', {csv}")
    return out


def _merge_products(main_ckpt: str, new_results: list, new_polys: list, products: list[str]) -> tuple[list, list]:
    """Combine a products-only placement run with the saved results for the other products, then make the merged
    set the main checkpoint (the previous one is kept as a backup, once)."""
    suffixes = tuple(f"_{k}" for k in products)
    base_res, base_polys = {}, []
    with open(main_ckpt) as fh:
        for line in fh:
            try:
                r, pl = json.loads(line)
            except ValueError:
                continue
            base_res[r["site_id"]] = r
            base_polys.extend(pl)
    new_by = {r["site_id"]: r for r in new_results}
    merged = []
    for sid in list(base_res) + [s for s in new_by if s not in base_res]:
        r = {k: v for k, v in base_res.get(sid, {}).items() if not k.endswith(suffixes)}
        r.update(new_by.get(sid, {}))
        merged.append(r)
    polys = [p for p in base_polys if p["product"] not in products] + list(new_polys)
    backup = main_ckpt.replace(".jsonl", f"_pre_{'_'.join(products)}.jsonl")
    if not os.path.exists(backup):
        os.replace(main_ckpt, backup)
    by_site: dict = {}
    for p in polys:
        by_site.setdefault(p["site_id"], []).append(p)
    with open(main_ckpt + ".tmp", "w") as fh:
        for r in merged:
            fh.write(json.dumps([r, by_site.get(r["site_id"], [])]) + "\n")
    os.replace(main_ckpt + ".tmp", main_ckpt)
    log(f"  merged {len(new_by):,} re-placed sites ({', '.join(products)}) into {os.path.basename(main_ckpt)}; previous kept as {os.path.basename(backup)}")
    return merged, polys


def apply_lead_type(out: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    """lead_type: FITS (a product fits as the site stands) | FITS_IF_GARAGE_REMOVED (fits only once garage /
    sleepout outlines are removed; a separate lead type, not a fail) | NO_FIT. Failed sites: blank."""
    out = out.copy()
    keys = list(cfg["products"])
    fits = out[[f"fits_{k}" for k in keys]].any(axis=1)
    nog = out[[f"fits_nogarage_{k}" for k in keys]].any(axis=1)
    out["lead_type"] = np.where(out["status"] == "fail", "",
                                np.where(fits, "FITS", np.where(nog, "FITS_IF_GARAGE_REMOVED", "NO_FIT")))
    m = out["lead_type"] == "FITS_IF_GARAGE_REMOVED"
    out.loc[m, "reason_codes"] = out.loc[m, "reason_codes"].fillna("").map(lambda c: "|".join(filter(None, [c, "FITS_IF_GARAGE_REMOVED"])))
    out.loc[m, "reasons"] = out.loc[m, "reasons"].fillna("").map(
        lambda r: "; ".join(filter(None, [r, "placement: fits only if the garage/sleepout is removed"])))
    return out


def apply_olfp_near(out: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    """Any placed footprint within olfp_near_m of an overland flow path -> review (OLFP_NEAR).

    Conservative: the site is flagged if any fitting product's footprint is that close. status_m2 keeps the
    pre-placement status."""
    near_m = cfg["placement"]["olfp_near_m"]
    out = out.copy()
    out["status_m2"] = out["status"]
    for i, r in out.iterrows():
        if r["status"] == "fail":
            continue
        close = [(cfg["products"][k]["label"], r.get(f"olfp_dist_{k}")) for k in cfg["products"]
                 if r.get(f"fits_{k}") and pd.notna(r.get(f"olfp_dist_{k}")) and r.get(f"olfp_dist_{k}") <= near_m]
        if not close:
            continue
        txt = ", ".join(f"{lbl} {d:.1f} m" for lbl, d in close)
        out.at[i, "status"] = "review"
        out.at[i, "reason_codes"] = "|".join(filter(None, [r["reason_codes"], "OLFP_NEAR"]))
        out.at[i, "reasons"] = "; ".join(filter(None, [r["reasons"],
                                                        f"olfp: footprint within {near_m:g} m of an overland flow path ({txt})"]))
    return out


# --------------------------------------------------------------------------------------------- hand-check ---
def handcheck(cfg: dict, n_pass: int = 50, n_fail: int = 20, seed: int = 7, include: list[str] = (),
              name: str | None = None, n_vision: int = 0) -> str:
    """Random passes (pass + a product fits) and fails (failed rules, or passed but nothing fits), plus any
    addresses in `include` (matched case-insensitively by prefix), which count towards their own category."""
    from pyproj import Transformer
    to_wgs = Transformer.from_crs(2193, 4326, always_xy=True).transform
    res = _read(cfg, "results")
    bc = _read(cfg, "building_class")
    evidence = {sid: " | ".join(f"{r.cls} {r.area_m2:.0f} m² [{r.decided_by}: {r.evidence}]"
                                for r in g.sort_values("area_m2", ascending=False).itertuples())
                for sid, g in bc.groupby("site_id")}
    fits = [f"fits_{k}" for k in cfg["products"]]
    res["check"] = np.where((res["status"] == "pass") & (res["lead_type"] == "FITS"), "PASS",
                            np.where((res["status"] == "fail") | ((res["status"] == "pass") & (res["lead_type"] == "NO_FIT")),
                                     "FAIL", "REVIEW"))
    vis = bc[bc["decided_by"] == "vision"]
    crops = {sid: "; ".join(f"{r.cls}: {os.path.join(cfg['storage']['dir'], 'crops', f'{r.building_id}.png')}"
                            for r in g.itertuples())
             for sid, g in vis.groupby("site_id")}
    forced = pd.concat([res[res["address"].str.lower().str.startswith(a.lower())].head(1) for a in include]) if include else res.head(0)
    pool = res[~res["site_id"].isin(forced["site_id"])]
    parts = [forced]
    if n_vision:
        # vision-decided sites, spread across the classes the model chose (garage / sleepout / dwelling / unknown)
        picked = []
        groups = [g for _, g in vis[vis["site_id"].isin(pool["site_id"])].groupby("cls")]
        per = [list(g.sample(frac=1, random_state=seed)["site_id"].unique()) for g in groups]
        while len(picked) < n_vision and any(per):
            for lst in per:
                while lst and lst[0] in picked:
                    lst.pop(0)
                if lst and len(picked) < n_vision:
                    picked.append(lst.pop(0))
        vrows = pool[pool["site_id"].isin(picked)].assign(check="VISION")
        parts.append(vrows)
        pool = pool[~pool["site_id"].isin(picked)]
    for chk, n in (("PASS", n_pass), ("FAIL", n_fail)):
        n_left = max(0, n - int((forced["check"] == chk).sum()))
        cand = pool[pool["check"] == chk]
        parts.append(cand.sample(min(n_left, len(cand)), random_state=seed))
    sample = pd.concat(parts)
    rows = []
    for r in sample.itertuples():
        pt = r.geometry.representative_point()
        lon, lat = to_wgs(pt.x, pt.y)
        prods = "; ".join(f"{cfg['products'][k]['label']}: {getattr(r, f'footprint_{k}', None)} @ {getattr(r, f'rotation_{k}', None)}°, "
                          f"clearance {getattr(r, f'clearance_{k}', None)} m, flow path {getattr(r, f'olfp_dist_{k}', None)} m"
                          for k in cfg["products"] if getattr(r, f"fits_{k}", False))
        if r.status == "fail":
            why = r.reasons
        elif r.lead_type == "NO_FIT":
            why = "no product fits" + (f"; {r.reasons}" if r.reasons else "")
        else:
            why = r.reasons or ""
        rows.append({"check": r.check, "status": r.status, "address": r.address, "zone": r.zone, "title": r.title_type,
                     "site_m2": r.site_area_m2, "addresses": r.n_addresses, "outlines": r.outline_classes,
                     "lead_type": r.lead_type, "placement": prods, "reasons": why, "reason_codes": r.reason_codes,
                     "geomaps": "https://geomapspublic.aucklandcouncil.govt.nz/viewer/index.html",
                     "geomaps_search": r.address, "nztm_xy": f"{pt.x:.0f}, {pt.y:.0f}",
                     "satellite": f"https://www.google.com/maps/@{lat:.6f},{lon:.6f},40m/data=!3m1!1e3",
                     "building_evidence": evidence.get(r.site_id, ""),
                     "vision_crops": crops.get(r.site_id, ""),
                     "your_verdict": "", "notes": ""})
    path = os.path.join(cfg["storage"]["dir"], name or f"{area_slug(cfg)}_handcheck.csv")
    pd.DataFrame(rows).to_csv(path, index=False)
    log(f"hand-check pack: {len(rows)} sites -> {path}")
    return path


# ----------------------------------------------------------------------------------------------- export ---
def export_leads(cfg: dict, path: str | None = None) -> str:
    """All sites, passes first. Sort: status (pass, likely, review, fail), then tier (1, 2, none), then lead type (FITS, FITS_IF_GARAGE_REMOVED,
    NO_FIT), then best spare clearance (largest first). Addresses and parcels only: no owner data."""
    from pyproj import Transformer
    to_wgs = Transformer.from_crs(2193, 4326, always_xy=True).transform
    res = _read(cfg, "results")
    try:
        rents = pd.DataFrame(_read(cfg, "rents").drop(columns="geometry"))
        res = res.merge(rents, on="site_id", how="left")
    except Exception:  # noqa: BLE001  (rents stage not run yet)
        rents = None
    keys = list(cfg["products"])
    from .tiers import tiers
    res = pd.concat([res, tiers(res, cfg)], axis=1)
    res["_t"] = res["tier"].map({"tier1": 0, "tier2": 1}).fillna(2)
    res["_s"] = res["status"].map({"pass": 0, "likely": 1, "review": 2, "fail": 3})
    res["_l"] = res["lead_type"].fillna("").map({"FITS": 0, "FITS_IF_GARAGE_REMOVED": 1, "NO_FIT": 2}).fillna(3)
    res["best_clearance_m"] = res[[f"clearance_{k}" for k in keys if f"clearance_{k}" in res]].max(axis=1)
    res = res.sort_values(["_s", "_t", "_l", "best_clearance_m"], ascending=[True, True, True, False])
    rows = []
    for r in res.itertuples():
        pt = r.geometry.representative_point()
        lon, lat = to_wgs(pt.x, pt.y)
        row = {"rank": len(rows) + 1, "address": r.address, "suburb": r.suburb, "status": r.status, "tier": r.tier,
               "lead_type": r.lead_type or "", "reason_codes": r.reason_codes or "", "reasons": r.reasons or "",
               "zone": r.zone, "title_type": r.title_type, "legal_description": r.legal_description,
               "site_m2": r.site_area_m2, "n_addresses": r.n_addresses, "outline_classes": r.outline_classes,
               "best_clearance_m": r.best_clearance_m}
        for k in keys:
            lbl = k
            row.update({f"{lbl}_fits": bool(getattr(r, f"fits_{k}")),
                        f"{lbl}_footprint": getattr(r, f"footprint_{k}", None), f"{lbl}_rotation": getattr(r, f"rotation_{k}", None),
                        f"{lbl}_clearance_m": getattr(r, f"clearance_{k}", None), f"{lbl}_rear_yard": getattr(r, f"rear_yard_{k}", None),
                        f"{lbl}_slope_mean": getattr(r, f"slope_mean_{k}", None), f"{lbl}_access_m": getattr(r, f"access_{k}", None),
                        f"{lbl}_hazard_m": getattr(r, f"hazard_dist_{k}", None), f"{lbl}_flowpath_m": getattr(r, f"olfp_dist_{k}", None),
                        f"{lbl}_coverage": getattr(r, f"coverage_{k}", None),
                        f"{lbl}_crane_needed": (None if pd.isna(getattr(r, f"crane_needed_{k}")) else bool(getattr(r, f"crane_needed_{k}"))),
                        f"{lbl}_all_in_cost": int(getattr(r, f"all_in_cost_{k}")),
                        f"{lbl}_tier1": bool(getattr(r, f"tier1_{k}"))})
        if rents is not None:
            row.update({"sa2": f"{r.sa2_code} {r.sa2_name}" if isinstance(r.sa2_code, str) else ""})
            for k in keys:
                row.update({f"rent_{k}_lq": getattr(r, f"rent_{k}_lq", None), f"rent_{k}_median": getattr(r, f"rent_{k}_median", None),
                            f"rent_{k}_uq": getattr(r, f"rent_{k}_uq", None), f"bonds_{k}": getattr(r, f"bonds_{k}", None),
                            f"rent_{k}_source": getattr(r, f"rent_{k}_source", None)})
        row.update({"nztm_x": round(pt.x), "nztm_y": round(pt.y), "lat": round(lat, 6), "lon": round(lon, 6),
                    "geomaps": "https://geomapspublic.aucklandcouncil.govt.nz/viewer/index.html",
                    "satellite": f"https://www.google.com/maps/@{lat:.6f},{lon:.6f},40m/data=!3m1!1e3",
                    "site_id": r.site_id})
        rows.append(row)
    path = path or os.path.join("output", f"{area_slug(cfg)}_leads.csv")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    pd.DataFrame(rows).to_csv(path, index=False)
    log(f"leads: {len(rows):,} sites -> {path}")
    return path
