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
from ..scan import log, paged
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

    def council_layer(self, key: str, area_geom, where: str = "1=1", page: int = 1000) -> gpd.GeoDataFrame:
        if self.has(key):
            return self.read(key)
        minx, miny, maxx, maxy = area_geom.buffer(250).bounds
        env = json.dumps({"xmin": minx, "ymin": miny, "xmax": maxx, "ymax": maxy, "spatialReference": {"wkid": 2193}})
        feats = paged(self.L[key], {"where": where, "outFields": "*", "returnGeometry": "true", "outSR": 2193,
                                    "geometry": env, "geometryType": "esriGeometryEnvelope", "inSR": 2193,
                                    "spatialRel": "esriSpatialRelIntersects"}, page=page, label=key)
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

    def sites(self, area_geom) -> gpd.GeoDataFrame:
        """Council property records (one per rating site) whose interior point lies in the area."""
        if self.has("council_sites"):
            return self.read("council_sites")
        if True:
            minx, miny, maxx, maxy = area_geom.bounds
            env = json.dumps({"xmin": minx, "ymin": miny, "xmax": maxx, "ymax": maxy, "spatialReference": {"wkid": 2193}})
            feats = paged(self.L["property"], {
                "where": "SITESTATUS='Current' AND SITETYPE='Standard' AND PARENTPROPERTYID IS NULL",
                "outFields": "OBJECTID,PROPERTYID,FORMATTEDADDRESS,SUBURBNAME,PROPERTYDESCRIPTION,FORMATTEDTITLES",
                "returnGeometry": "true", "outSR": 2193, "geometry": env, "geometryType": "esriGeometryEnvelope",
                "inSR": 2193, "spatialRel": "esriSpatialRelIntersects"}, page=1000, label="sites")
            rows, geoms = [], []
            for f in feats:
                g = esri_polygon((f.get("geometry") or {}).get("rings") or [])
                if g is None or g.is_empty:
                    continue
                rows.append(f["attributes"])
                geoms.append(g)
            gdf = gpd.GeoDataFrame(rows, geometry=geoms, crs=2193)
        gdf = gdf[gdf.representative_point().within(area_geom)].drop_duplicates("PROPERTYID").reset_index(drop=True)
        self.write(gdf, "council_sites", "Auckland Council property", self.L["property"])
        return gdf

    def linz_per_site(self, sites: gpd.GeoDataFrame, workers: int = 12):
        """Owned LINZ parcels, building outlines and title type for every site (cached per request)."""
        if self.has("sites") and self.has("buildings"):
            return self.read("sites"), self.read("buildings")
        L = self.cfg["sources"]["linz_layers"]

        def one(row):
            g = row.geometry
            pt = g.representative_point()
            lon, lat = TO_WGS(pt.x, pt.y)
            minx, miny, maxx, maxy = g.bounds
            radius = min(1000, int(math.hypot(maxx - minx, maxy - miny) / 2 + 15))
            out = {"pid": row.PROPERTYID, "err": None}
            try:
                parcels = self.linz(L["parcels"], lon, lat, radius)
                buildings = self.linz(L["buildings"], lon, lat, radius + 10)
                titles = self.linz(L["titles"], lon, lat, 0, geometry=False)
            except Exception as e:  # noqa: BLE001
                out["err"] = str(e)[:200]
                return out
            out.update(parcels=parcels, buildings=buildings, titles=titles, lon=lon, lat=lat)
            return out

        results = {}
        with ThreadPoolExecutor(workers) as ex:
            futs = [ex.submit(one, r) for r in sites.itertuples()]
            for i, f in enumerate(as_completed(futs)):
                r = f.result()
                results[r["pid"]] = r
                if i % 500 == 0:
                    log(f"  LINZ per-site {i:,}/{len(sites):,}")

        site_rows, site_geoms, b_rows, b_geoms, seen_b = [], [], [], [], set()
        for row in sites.itertuples():
            r = results.get(row.PROPERTYID) or {"err": "no result"}
            council_geom = row.geometry
            geom, geom_src, apps = council_geom, "council", []
            title = {"value": None, "status": "unverified", "note": r.get("err") or ""}
            if not r.get("err"):
                geom, geom_src, apps = owned_parcels(r["parcels"], row.PROPERTYDESCRIPTION, row.FORMATTEDTITLES, council_geom)
                rows_t = [f["properties"] for f in r["titles"] if (f["properties"].get("status") or "LIVE").upper() == "LIVE"]
                tf = title_fact_from_linz(rows_t)
                title = {"value": tf.value, "status": tf.status, "note": tf.note[:300]}
                for b in r["buildings"]:
                    bid = b["properties"].get("building_id") or b.get("id")
                    if bid in seen_b:
                        continue
                    bg = shp_transform(TO_NZTM, shape(b["geometry"]))
                    if bg.representative_point().within(geom):
                        seen_b.add(bid)
                        b_rows.append({"building_id": bid, "site_id": row.PROPERTYID, "area_m2": round(bg.area, 1),
                                       "use": b["properties"].get("use")})
                        b_geoms.append(bg)
            site_rows.append({"site_id": row.PROPERTYID, "address": row.FORMATTEDADDRESS, "suburb": row.SUBURBNAME,
                              "legal_description": row.PROPERTYDESCRIPTION, "title_refs": row.FORMATTEDTITLES,
                              "council_area_m2": round(council_geom.area, 1), "site_area_m2": round(geom.area, 1),
                              "geom_source": geom_src, "linz_parcels": "; ".join(apps),
                              "title_type": title["value"], "title_status": title["status"], "title_note": title["note"],
                              "lookup_error": r.get("err"), "council_wkt": council_geom.wkt})
            site_geoms.append(geom)
        sites_out = gpd.GeoDataFrame(site_rows, geometry=site_geoms, crs=2193)
        bld = gpd.GeoDataFrame(b_rows, geometry=b_geoms, crs=2193) if b_rows else gpd.GeoDataFrame(geometry=[], crs=2193)
        self.write(sites_out, "sites", "LINZ NZ Primary Parcels + Property Titles", "layers 50772, 50804",
                   {"errors": int(sites_out["lookup_error"].notna().sum())})
        self.write(bld, "buildings", "LINZ NZ Building Outlines", "layer 101290")
        return sites_out, bld

    def dem(self, area_geom) -> str:
        path = os.path.join(self.dir, f"{self.slug}_dem.tif")
        if os.path.exists(path):
            return path
        import rasterio
        from rasterio.merge import merge
        os.environ.setdefault("CURL_CA_BUNDLE", "/root/.ccr/ca-bundle.crt")
        if os.environ.get("HTTPS_PROXY"):
            os.environ.setdefault("GDAL_HTTP_PROXY", os.environ["HTTPS_PROXY"])
        minx, miny, maxx, maxy = area_geom.buffer(50).bounds
        wminx, wminy = TO_WGS(minx, miny)
        wmaxx, wmaxy = TO_WGS(maxx, maxy)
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
        self.dem(area_geom)
        return {s["name"]: s["records"] for s in self.state.sources(self.slug)}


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
