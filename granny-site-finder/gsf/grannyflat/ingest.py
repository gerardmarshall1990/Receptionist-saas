"""M1 ingest: download every layer for the pilot area, clip it, write GeoPackage layers, log sources.

Reuses the shared data layer: gsf.scan.paged (council paging/resume), gsf.lookups.http.HttpClient (cached
LINZ requests), gsf.titles (title classification), gsf.lookups.linz.own_lots (owned vs shared lots).
Every download is cached: a GeoPackage layer that exists is not fetched again; LINZ responses live in the
HTTP cache. Run: python -m gsf.grannyflat.run ingest
"""
from __future__ import annotations

import json
import math
import os
import re
from concurrent.futures import ThreadPoolExecutor, as_completed

import geopandas as gpd
import numpy as np
import pyogrio
import requests
from pyproj import Transformer
from shapely.geometry import box, mapping, shape
from shapely.ops import transform as shp_transform, unary_union

from ..lookups.http import HttpClient, LookupFailed
from ..lookups.linz import norm_appellation, own_lots
from ..scan import log, paged, q
from ..titles import title_fact_from_linz
from .config import area_slug
from .store import State

TO_NZTM = Transformer.from_crs(4326, 2193, always_xy=True).transform
TO_WGS = Transformer.from_crs(2193, 4326, always_xy=True).transform
_SHARE_SEG = re.compile(r"\b\d+\s*/\s*\d+\s*(?:SH|SHARE)\s+(?:IN\s+)?((?:(?:PT|PART)\s+)?(?:LOT|SEC(?:TION)?|ALLOT(?:MENT)?)\s+\w+\s+(?:DP|SO|LT)\s*\d+)", re.I)


class Ingest:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.slug = area_slug(cfg)
        self.dir = cfg["storage"]["dir"]
        self.gpkg = os.path.join(self.dir, f"{self.slug}.gpkg")
        self.state = State(os.path.join(self.dir, "state.sqlite"))
        self.http = HttpClient(os.path.join(self.dir, "http_cache.sqlite"), timeout_s=60, retries=4,
                               min_interval_s=0.02)
        self.key = os.environ.get("LINZ_API_KEY", "")
        base = cfg["sources"]["council_base"]
        self.L = {k: f"{base}/{v}/FeatureServer/0" for k, v in cfg["sources"]["council_layers"].items()}

    # -------------------------------------------------------------- helpers --
    def has(self, layer: str) -> bool:
        return os.path.exists(self.gpkg) and layer in [l[0] for l in pyogrio.list_layers(self.gpkg)]

    def read(self, layer: str) -> gpd.GeoDataFrame:
        return gpd.read_file(self.gpkg, layer=layer)

    def write(self, gdf: gpd.GeoDataFrame, layer: str, source: str, url: str, detail: dict | None = None):
        gdf.to_file(self.gpkg, layer=layer, driver="GPKG")
        self.state.record_source(layer, self.slug, url, len(gdf), detail)
        log(f"  {layer}: {len(gdf):,} rows ({source})")

    def linz(self, layer: int, lon: float, lat: float, radius: int, geometry: bool = True) -> list[dict]:
        if not self.key:
            raise LookupFailed("LINZ_API_KEY not set")
        params = {"layer": layer, "x": round(lon, 7), "y": round(lat, 7), "radius": int(radius),
                  "max_results": 100, "geometry": "true" if geometry else "false", "with_field_names": "true"}
        d = self.http.request_json("GET", self.cfg["sources"]["linz_query"], params, cache_days=90,
                                   headers={"Authorization": f"key {self.key}"})
        return (((d.get("vectorQuery") or {}).get("layers") or {}).get(str(layer)) or {}).get("features", [])

    # ---------------------------------------------------------------- stages --
    def area(self) -> gpd.GeoDataFrame:
        if self.has("area"):
            return self.read("area")
        boards = self.cfg["area"].get("local_boards")
        if boards:
            return self._board_area(boards)
        lon, lat = self.cfg["area"]["seed_point"]
        feats = self.linz(self.cfg["sources"]["linz_layers"]["suburbs"], lon, lat, 0)
        f = next((f for f in feats if (f["properties"].get("name") or "").lower() == self.cfg["area"]["name"].lower()), None)
        if not f:
            raise LookupFailed(f"suburb {self.cfg['area']['name']} not found at the seed point")
        geom = shp_transform(TO_NZTM, shape(f["geometry"]))
        gdf = gpd.GeoDataFrame([{"name": f["properties"]["name"], "population": f["properties"].get("population_estimate")}],
                               geometry=[geom], crs=2193)
        self.write(gdf, "area", "LINZ NZ Suburbs and Localities", "layer 113764")
        return gdf

    def _board_area(self, boards: list[str]) -> gpd.GeoDataFrame:
        """Union of the named Auckland Council local board polygons."""
        names = ",".join("'" + b.replace("'", "''") + "'" for b in boards)
        feats = paged(self.L["local_boards"], {"where": f"BOARD IN ({names})", "outFields": "BOARD",
                                               "returnGeometry": "true", "outSR": 2193}, page=50, label="local_boards")
        found = {f["attributes"]["BOARD"] for f in feats}
        missing = set(boards) - found
        if missing:
            raise LookupFailed(f"local board(s) not found: {sorted(missing)}")
        geom = unary_union([esri_polygon(f["geometry"]["rings"]) for f in feats])
        gdf = gpd.GeoDataFrame([{"name": self.cfg["area"]["name"], "boards": "; ".join(sorted(found))}],
                               geometry=[geom], crs=2193)
        self.write(gdf, "area", "Auckland Council local board boundaries", self.L["local_boards"])
        return gdf

    def council_layer(self, key: str, area_geom, where: str = "1=1", page: int = 1000) -> gpd.GeoDataFrame:
        if self.has(key):
            return self.read(key)
        feats = self._council_feats(key, area_geom, where, page)
        rows, geoms = [], []
        for f in feats:
            g = f.get("geometry") or {}
            if "rings" in g:
                geom = esri_polygon(g["rings"])
            elif "paths" in g:
                from shapely.geometry import MultiLineString
                geom = MultiLineString(g["paths"])
            else:
                continue
            if geom is None or geom.is_empty:
                continue
            rows.append({k: v for k, v in f["attributes"].items() if k not in ("Shape__Area", "Shape__Length")})
            geoms.append(geom)
        gdf = gpd.GeoDataFrame(rows, geometry=geoms, crs=2193) if rows else gpd.GeoDataFrame(geometry=[], crs=2193)
        gdf = gdf[gdf.intersects(area_geom.buffer(250))]
        self.write(gdf, key, "Auckland Council open data", self.L[key])
        return gdf

    def _council_feats(self, key: str, area_geom, where: str, page: int, out_fields: str = "*",
                       margin: float = 250) -> list[dict]:
        """One envelope query, or, when it matches more than sources.council_tile_over features (ArcGIS rejects
        deep result offsets), a grid of sources.council_tile_m tiles that touch the area. For urban_only areas,
        tiles more than 250 m from any non-rural zone are skipped (their sites are dropped anyway)."""
        url = self.L[key]
        base = {"where": where, "outFields": out_fields, "returnGeometry": "true", "outSR": 2193,
                "geometryType": "esriGeometryEnvelope", "inSR": 2193, "spatialRel": "esriSpatialRelIntersects"}

        def env(b):
            return json.dumps({"xmin": b[0], "ymin": b[1], "xmax": b[2], "ymax": b[3], "spatialReference": {"wkid": 2193}})
        bounds = area_geom.buffer(margin).bounds
        src = self.cfg["sources"]
        if q(url, {**base, "geometry": env(bounds), "returnCountOnly": "true"})["count"] <= src["council_tile_over"]:
            return paged(url, {**base, "geometry": env(bounds)}, page=page, label=key)
        from shapely.geometry import box
        keep = area_geom.buffer(margin)
        urban = None
        if self.cfg["area"].get("urban_only") and key != "zone" and self.has("zone"):
            from .pipeline import _zone_names
            r = self.cfg["rules"]
            zones = self.read("zone")
            name = zones["ZONE"].map(_zone_names(self.cfg)).fillna("")
            rural = name.map(lambda z: z.startswith(tuple(r["review_zone_prefixes"])) or z in r["review_zones"])
            urban = zones[~rural].geometry.reset_index(drop=True)
        t = src["council_tile_m"]
        tiles = []
        x = bounds[0]
        while x < bounds[2]:
            y = bounds[1]
            while y < bounds[3]:
                b = (x, y, min(x + t, bounds[2]), min(y + t, bounds[3]))
                tb = box(*b)
                if tb.intersects(keep) and (urban is None or len(urban.sindex.query(tb.buffer(250), "intersects"))):
                    tiles.append(b)
                y += t
            x += t
        log(f"  {key}: tiled query, {len(tiles)} tiles of {t:,} m")
        seen, out = set(), []
        for i, b in enumerate(tiles):
            for f in paged(url, {**base, "geometry": env(b)}, page=page, label=f"{key} tile {i + 1}/{len(tiles)}"):
                oid = f["attributes"].get("OBJECTID")
                if oid is None or oid not in seen:
                    seen.add(oid)
                    out.append(f)
        return out

    def sites(self, area_geom) -> gpd.GeoDataFrame:
        """Council property records (one per rating site) whose interior point lies in the area."""
        if self.has("council_sites"):
            return self.read("council_sites")
        if True:
            feats = self._council_feats(
                "property", area_geom, "SITESTATUS='Current' AND SITETYPE='Standard' AND PARENTPROPERTYID IS NULL",
                page=1000, out_fields="OBJECTID,PROPERTYID,FORMATTEDADDRESS,SUBURBNAME,PROPERTYDESCRIPTION,FORMATTEDTITLES",
                margin=0)
            rows, geoms = [], []
            for f in feats:
                g = esri_polygon((f.get("geometry") or {}).get("rings") or [])
                if g is None or g.is_empty:
                    continue
                rows.append(f["attributes"])
                geoms.append(g)
            gdf = gpd.GeoDataFrame(rows, geometry=geoms, crs=2193)
        gdf = gdf[gdf.representative_point().within(area_geom)].drop_duplicates("PROPERTYID").reset_index(drop=True)
        gdf = self._area_filters(gdf)
        self.write(gdf, "council_sites", "Auckland Council property", self.L["property"])
        return gdf

    def _area_filters(self, gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
        """Area options: exclude_suburbs (council SUBURBNAME), urban_only (drop sites whose interior point is in a
        rural zone: rules.review_zone_prefixes / review_zones)."""
        a = self.cfg["area"]
        n0 = len(gdf)
        if a.get("exclude_suburbs"):
            gdf = gdf[~gdf["SUBURBNAME"].isin(a["exclude_suburbs"])]
            log(f"  exclude_suburbs: {n0 - len(gdf):,} sites dropped")
        if a.get("urban_only"):
            from .pipeline import _zone_names
            r = self.cfg["rules"]
            zones = self.read("zone")
            zones = zones.assign(zone_name=zones["ZONE"].map(_zone_names(self.cfg)))
            rural = zones["zone_name"].fillna("").map(
                lambda z: z.startswith(tuple(r["review_zone_prefixes"])) or z in r["review_zones"])
            pts = gpd.GeoDataFrame(geometry=gdf.representative_point(), index=gdf.index, crs=2193)
            hit = gpd.sjoin(pts, zones[rural][["geometry"]], predicate="within", how="inner").index.unique()
            n1 = len(gdf)
            gdf = gdf.drop(index=hit)
            log(f"  urban_only: {n1 - len(gdf):,} rural-zoned sites dropped")
        return gdf.reset_index(drop=True)

    def linz_per_site(self, sites: gpd.GeoDataFrame, workers: int = 12):
        """Owned LINZ parcels, building outlines and title type for every site (cached per request)."""
        if self.has("sites") and self.has("buildings"):
            return self.read("sites"), self.read("buildings")
        L = self.cfg["sources"]["linz_layers"]

        def one(row):
            council_geom = row.geometry
            pt = council_geom.representative_point()
            lon, lat = TO_WGS(pt.x, pt.y)
            minx, miny, maxx, maxy = council_geom.bounds
            radius = min(1000, int(math.hypot(maxx - minx, maxy - miny) / 2 + 15))
            err, geom, geom_src, apps, blds = None, council_geom, "council", [], []
            title = {"value": None, "status": "unverified", "note": ""}
            try:
                parcels = self.linz(L["parcels"], lon, lat, radius)
                buildings = self.linz(L["buildings"], lon, lat, radius + 10)
                titles = self.linz(L["titles"], lon, lat, 0, geometry=False)
            except Exception as e:  # noqa: BLE001
                err = str(e)[:200]
                title["note"] = err
            if err is None:
                geom, geom_src, apps = owned_parcels(parcels, row.PROPERTYDESCRIPTION, row.FORMATTEDTITLES, council_geom)
                rows_t = [f["properties"] for f in titles if (f["properties"].get("status") or "LIVE").upper() == "LIVE"]
                tf = title_fact_from_linz(rows_t)
                title = {"value": tf.value, "status": tf.status, "note": tf.note[:300]}
                for b in buildings:
                    bid = b["properties"].get("building_id") or b.get("id")
                    bg = shp_transform(TO_NZTM, shape(b["geometry"]))
                    if bg.representative_point().within(geom):
                        blds.append(({"building_id": bid, "site_id": row.PROPERTYID, "area_m2": round(bg.area, 1),
                                      "use": b["properties"].get("use")}, bg))
            site = {"site_id": row.PROPERTYID, "address": row.FORMATTEDADDRESS, "suburb": row.SUBURBNAME,
                    "legal_description": row.PROPERTYDESCRIPTION, "title_refs": row.FORMATTEDTITLES,
                    "council_area_m2": round(council_geom.area, 1), "site_area_m2": round(geom.area, 1),
                    "geom_source": geom_src, "linz_parcels": "; ".join(apps),
                    "title_type": title["value"], "title_status": title["status"], "title_note": title["note"],
                    "lookup_error": err, "council_wkt": council_geom.wkt}
            return row.Index, site, geom, blds

        out = {}
        with ThreadPoolExecutor(workers) as ex:
            futs = [ex.submit(one, r) for r in sites.itertuples()]
            for i, f in enumerate(as_completed(futs)):
                idx, site, geom, blds = f.result()
                out[idx] = (site, geom, blds)
                if i % 2000 == 0:
                    log(f"  LINZ per-site {i:,}/{len(sites):,}")

        site_rows, site_geoms, b_rows, b_geoms, seen_b = [], [], [], [], set()
        for idx in sorted(out):
            site, geom, blds = out[idx]
            site_rows.append(site)
            site_geoms.append(geom)
            for attrs, bg in blds:
                if attrs["building_id"] in seen_b:
                    continue
                seen_b.add(attrs["building_id"])
                b_rows.append(attrs)
                b_geoms.append(bg)
        sites_out = gpd.GeoDataFrame(site_rows, geometry=site_geoms, crs=2193)
        errs = sites_out["lookup_error"].dropna()
        if len(errs) > max(10, self.cfg["sources"]["max_lookup_error_share"] * len(sites_out)):
            raise LookupFailed(f"LINZ per-site: {len(errs):,}/{len(sites_out):,} lookups failed "
                               f"(most common: {errs.astype(str).str[:80].mode().iloc[0]}); layers not written")
        bld = gpd.GeoDataFrame(b_rows, geometry=b_geoms, crs=2193) if b_rows else gpd.GeoDataFrame(geometry=[], crs=2193)
        self.write(sites_out, "sites", "LINZ NZ Primary Parcels + Property Titles", "layers 50772, 50804",
                   {"errors": int(sites_out["lookup_error"].notna().sum())})
        self.write(bld, "buildings", "LINZ NZ Building Outlines", "layer 101290")
        return sites_out, bld

    def dem(self, area_geom, sites: gpd.GeoDataFrame | None = None) -> str:
        """LiDAR 1 m DEM. Small areas: one merged GeoTIFF (<slug>_dem.tif). Large areas: the 1:10000 DEM tiles
        (4.8 x 7.2 km) that hold at least one site, downloaded once to <storage>/dem_tiles/ and listed in
        <slug>_dem_tiles.json; placement reads a window per site. For each tile the first collection in
        `dem_collections` that has it wins (newest first)."""
        from .aerial import tiles_for_bounds
        path = os.path.join(self.dir, f"{self.slug}_dem.tif")
        index = os.path.join(self.dir, f"{self.slug}_dem_tiles.json")
        if os.path.exists(path) or os.path.exists(index):
            return path if os.path.exists(path) else index
        minx, miny, maxx, maxy = area_geom.buffer(50).bounds
        names = tiles_for_bounds(minx, miny, maxx, maxy, scale=10000)
        if len(names) <= 4:
            return self._dem_merged(area_geom, path)
        if sites is not None and len(sites):
            from shapely import STRtree
            tree = STRtree(list(sites.geometry))
            keep = []
            for n in names:
                tb = _tile_bounds(n)
                if len(tree.query(box(*tb))):
                    keep.append(n)
            names = keep
        avail = []
        for col_url in self.cfg["sources"]["dem_collections"]:
            col = requests.get(col_url, timeout=60).json()
            base = col_url.rsplit("/", 1)[0]
            avail.append((col_url, base, {l["href"][2:].rsplit(".", 1)[0] for l in col["links"] if l["rel"] == "item"}))
        tdir = os.path.join(self.dir, "dem_tiles")
        os.makedirs(tdir, exist_ok=True)
        tiles, missing = [], []
        for n in names:
            src = next(((c, b) for c, b, items in avail if n in items), None)
            if src is None:
                missing.append(n)
                continue
            col_url, base = src
            local = os.path.join(tdir, f"{col_url.split('/')[-4]}_{n}.tiff")
            if not os.path.exists(local):
                it = requests.get(f"{base}/{n}.json", timeout=60).json()
                a = next(v for v in it["assets"].values() if v.get("type", "").startswith("image/tiff"))
                with requests.get(f"{base}/{a['href'][2:]}", stream=True, timeout=300) as r:
                    r.raise_for_status()
                    with open(local + ".part", "wb") as fh:
                        for chunk in r.iter_content(1 << 20):
                            fh.write(chunk)
                os.replace(local + ".part", local)
                log(f"  dem tile {n} <- {col_url.split('/')[-4]}")
            tiles.append({"name": n, "path": local, "bounds": _tile_bounds(n), "collection": col_url})
        if not tiles:
            raise LookupFailed("no LiDAR DEM tile covers the area")
        with open(index, "w") as fh:
            json.dump({"tiles": tiles, "missing": missing}, fh, indent=1)
        self.state.record_source("dem", self.slug, "nz-elevation dem_1m", len(tiles), {"missing": missing})
        log(f"  dem: {len(tiles)} tiles ({len(missing)} with no LiDAR) -> {index}")
        return index

    def _dem_merged(self, area_geom, path: str) -> str:
        import rasterio
        from rasterio.merge import merge
        os.environ.setdefault("CURL_CA_BUNDLE", "/root/.ccr/ca-bundle.crt")
        if os.environ.get("HTTPS_PROXY"):
            os.environ.setdefault("GDAL_HTTP_PROXY", os.environ["HTTPS_PROXY"])
        minx, miny, maxx, maxy = area_geom.buffer(50).bounds
        wminx, wminy = TO_WGS(minx, miny)
        wmaxx, wmaxy = TO_WGS(maxx, maxy)
        hrefs = []
        for col_url in self.cfg["sources"]["dem_collections"]:
            col = requests.get(col_url, timeout=60).json()
            base = col_url.rsplit("/", 1)[0]
            hrefs = []
            for l in col["links"]:
                if l["rel"] != "item":
                    continue
                it = requests.get(f"{base}/{l['href'][2:]}", timeout=60).json()
                bb = it["bbox"]
                if bb[0] < wmaxx and bb[2] > wminx and bb[1] < wmaxy and bb[3] > wminy:
                    a = next(v for v in it["assets"].values() if v.get("type", "").startswith("image/tiff"))
                    hrefs.append(f"/vsicurl/{base}/{a['href'][2:]}")
            if hrefs:
                break
        if not hrefs:
            raise LookupFailed("no LiDAR DEM tile covers the area")
        srcs = [rasterio.open(h) for h in hrefs]
        mosaic, trans = merge(srcs, bounds=(minx, miny, maxx, maxy), nodata=-9999)
        prof = srcs[0].profile.copy()
        prof.update(driver="GTiff", height=mosaic.shape[1], width=mosaic.shape[2], transform=trans, nodata=-9999,
                    compress="deflate", tiled=True, blockxsize=512, blockysize=512, count=1, dtype="float32")
        with rasterio.open(path, "w", **prof) as dst:
            dst.write(mosaic[0].astype(np.float32), 1)
        for s in srcs:
            s.close()
        self.state.record_source("dem", self.slug, col_url, len(hrefs), {"tiles": hrefs})
        log(f"  dem: {len(hrefs)} tiles -> {path}")
        return path

    def run(self, workers: int = 12) -> dict:
        log(f"M1 ingest: {self.cfg['area']['name']}")
        area_geom = self.area().geometry.iloc[0]
        rules = self.cfg["rules"]
        self.council_layer("zone", area_geom, "VERSIONSTATUS=4", page=500)
        for k in ("flood_plain", "flood_prone", "coastal_inundation", "heritage", "special_character", "onf", "onl"):
            self.council_layer(k, area_geom, page=500)
        self.council_layer("sea", area_geom, f"TYPE IN ({','.join(map(str, rules['sea_types']))})", page=500)
        self.council_layer("overland_flow_path", area_geom, "CatchmentAreaGroup>=1", page=2000)
        sites = self.sites(area_geom)
        self.linz_per_site(sites, workers)
        self.dem(area_geom, self.read("sites"))
        return {s["name"]: s["records"] for s in self.state.sources(self.slug)}


def _tile_bounds(name: str) -> tuple[float, float, float, float]:
    """NZTM bounds of a map-sheet tile name like BA31_10000_0403 (inverse of aerial.tile_name)."""
    from .aerial import _REF_COL, _REF_ROW, _REF_X0, _REF_Y0, SCALES, SHEET_H, SHEET_W, _row_index
    sheet, scale, rc = name.split("_")
    n = SCALES[int(scale)]
    tw, th = SHEET_W / n, SHEET_H / n
    sx0 = _REF_X0 + (int(sheet[2:]) - _REF_COL) * SHEET_W
    sy0 = _REF_Y0 - (_row_index(sheet[:2]) - _row_index(_REF_ROW)) * SHEET_H
    row, col = int(rc[:2]), int(rc[2:])
    x0, y1 = sx0 + (col - 1) * tw, sy0 - (row - 1) * th
    return (x0, y1 - th, x0 + tw, y1)


def esri_polygon(rings):
    """Esri rings -> shapely (multi)polygon. Esri outer rings are clockwise, holes counter-clockwise.
    Holes are assigned to the outer ring containing them (STRtree, so big coastal polygons stay fast)."""
    from shapely import STRtree
    from shapely.geometry import Polygon
    from .. import geometry as geo
    if not rings:
        return None
    try:
        signed = [geo.ring_signed_area(r) for r in rings]
        outer_idx = [i for i, a in enumerate(signed) if a < 0] or [max(range(len(rings)), key=lambda i: abs(signed[i]))]
        outer_set = set(outer_idx)
        outers = [Polygon(rings[i]) for i in outer_idx]
        holes_for = {i: [] for i in range(len(outers))}
        if len(outer_idx) < len(rings):
            tree = STRtree(outers)
            for j, r in enumerate(rings):
                if j in outer_set or len(r) < 4:
                    continue
                pt = Polygon(r).representative_point()
                for k in tree.query(pt, predicate="within"):
                    holes_for[int(k)].append(r)
                    break
        polys = [Polygon(o.exterior.coords, holes_for[k]) for k, o in enumerate(outers)]
        g = unary_union(polys) if len(polys) > 1 else polys[0]
        return g if g.is_valid else g.buffer(0)
    except Exception:  # noqa: BLE001
        return None


def _s(v) -> str:
    """Text or '' (pandas gives NaN for missing strings)."""
    return v if isinstance(v, str) else ""


def owned_parcels(linz_parcels: list[dict], description: str | None, title_refs: str | None, council_geom):
    """Union of LINZ primary parcels the owner holds outright; shares in common/access lots excluded.
    Falls back to the council boundary when no parcel can be matched."""
    description, title_refs = _s(description), _s(title_refs)
    refs = {t.strip().upper() for t in title_refs.split(",") if t.strip()}
    shared = {norm_appellation(m.group(1)) for m in _SHARE_SEG.finditer(description)}
    own = own_lots(description)
    picked, apps = [], []
    for f in linz_parcels:
        p = f["properties"]
        app = norm_appellation(p.get("appellation"))
        if app and app in shared:
            continue
        ptitles = {t.strip().upper() for t in (p.get("titles") or "").split(",") if t.strip()}
        if (refs and ptitles & refs) or (not refs and app and app in own):
            g = shp_transform(TO_NZTM, shape(f["geometry"]))
            if g.intersects(council_geom.buffer(1)):
                picked.append(g)
                apps.append(p.get("appellation") or "")
    if not picked:
        return council_geom, "council (no LINZ parcel matched)", []
    g = unary_union(picked)
    return (g if g.is_valid else g.buffer(0)), "linz", apps
