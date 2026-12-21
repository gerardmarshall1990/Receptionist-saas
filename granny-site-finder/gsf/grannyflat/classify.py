"""Building classification: every LINZ outline on a site gets a class plus the evidence used.

Classes: main_house | garage | sleepout | second_dwelling | shed | unknown.
Order of evidence (all thresholds in config `buildings`):
  1. main house = the largest outline, if >= main_house_min_m2 (else the site has no main house)
  2. LINZ outline `use` attribute is recorded as evidence when populated (in practice only schools, hospitals,
     supermarkets: it never separates garages from dwellings)
  3. geometry: < shed_max = shed; >= second_dwelling_min = second_dwelling;
     2+ LINZ addresses on the parcel and >= multi_address_second_min = second_dwelling;
     shed_max..garage_max, compact, near frontage or shared driveway = garage
  4. anything else is ambiguous -> aerial crop -> vision model (garage / sleepout / dwelling / unsure + confidence)
     -> low confidence or unsure = unknown; no API key = unknown ("vision unavailable")
"""
from __future__ import annotations

import base64
import json
import math
import os
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed

import geopandas as gpd
import pandas as pd
from shapely import STRtree
from shapely.geometry import Point
from shapely.ops import unary_union

from ..scan import log
from .config import area_slug

MAIN, GARAGE, SLEEPOUT, SECOND, SHED, UNKNOWN = "main_house", "garage", "sleepout", "second_dwelling", "shed", "unknown"
LIKELY = "likely_accessory"             # garage / sleepout / other at likely_min_confidence..min_confidence
AMBIGUOUS = "ambiguous"                 # intermediate: needs the vision model
PROMPT_VERSION = "v1"
ROAD = 27


# ------------------------------------------------------------------------------------------- geometry ---
def compactness(geom) -> tuple[float, float]:
    """(aspect, rectangularity) of the minimum rotated rectangle."""
    mrr = geom.minimum_rotated_rectangle
    xs = list(mrr.exterior.coords)
    sides = sorted(math.dist(xs[i], xs[i + 1]) for i in range(2))
    aspect = sides[1] / sides[0] if sides[0] > 0 else float("inf")
    rect = geom.area / mrr.area if mrr.area > 0 else 0.0
    return aspect, rect


def road_frontage(site, council, roads: list, road_tree, tol: float):
    """Lot boundary within `tol` of a Road-zone polygon (council geometry included: it carries shared driveways)."""
    lot = council.union(site)
    near = [roads[i] for i in road_tree.query(lot.buffer(tol))] if road_tree is not None else []
    if not near:
        return None
    f = lot.boundary.intersection(unary_union(near).buffer(tol))
    return None if f.is_empty else f


def classify_geometry(outlines: list[dict], n_addresses: int, frontage, access, cfg: dict) -> list[dict]:
    """outlines: [{building_id, area_m2, geometry, use}]. Returns one dict per outline with cls (possibly
    'ambiguous'), evidence and decided_by. Pure: no I/O."""
    b = cfg["buildings"]
    out = []
    ordered = sorted(outlines, key=lambda o: -o["area_m2"])
    main_id = ordered[0]["building_id"] if ordered and ordered[0]["area_m2"] >= b["main_house_min_m2"] else None
    multi = n_addresses >= b["multi_address_min_addresses"]
    for o in ordered:
        a, g = o["area_m2"], o["geometry"]
        ev = []
        use = o.get("use")
        if use and str(use).lower() not in ("unknown", "none", "nan"):
            ev.append(f"LINZ use: {use}")
        if o["building_id"] == main_id:
            cls, by = MAIN, "geometry"
            ev.insert(0, f"largest outline ({a:.0f} m²)")
        elif a < b["shed_max_m2"]:
            cls, by = SHED, "geometry"
            ev.insert(0, f"{a:.0f} m² < {b['shed_max_m2']} m²")
        elif a >= b["second_dwelling_min_m2"]:
            cls, by = SECOND, "geometry"
            ev.insert(0, f"second outline {a:.0f} m² ≥ {b['second_dwelling_min_m2']} m²")
        elif multi and a >= b["multi_address_second_min_m2"] and main_id is not None:
            cls, by = SECOND, "address"
            ev.insert(0, f"{n_addresses} LINZ addresses on parcel and second outline {a:.0f} m² ≥ "
                         f"{b['multi_address_second_min_m2']} m²")
        else:
            aspect, rect = compactness(g)
            d_front = g.distance(frontage) if frontage is not None else None
            d_access = g.distance(access) if access is not None and not access.is_empty else None
            near = ((d_front is not None and d_front <= b["garage_frontage_max_m"])
                    or (d_access is not None and d_access <= b["garage_driveway_max_m"]))
            compact = aspect <= b["garage_max_aspect"] and rect >= b["garage_min_rectangularity"]
            geo_ev = (f"{a:.0f} m², aspect {aspect:.1f}, rectangularity {rect:.2f}, "
                      f"frontage {'n/a' if d_front is None else f'{d_front:.1f} m'}"
                      + ("" if d_access is None else f", driveway {d_access:.1f} m"))
            if a < b["garage_max_m2"] and compact and near:
                cls, by = GARAGE, "geometry"
                ev.insert(0, f"compact and near frontage/driveway ({geo_ev})")
            else:
                cls, by = AMBIGUOUS, "pending"
                ev.insert(0, f"not clearly a garage ({geo_ev})")
        out.append({"building_id": o["building_id"], "area_m2": a, "cls": cls, "decided_by": by,
                    "evidence": "; ".join(ev), "vision_label": None, "vision_confidence": None})
    return out


def apply_vision(entry: dict, result: dict | None, cfg: dict) -> dict:
    """Resolve an ambiguous entry with a visual result ({label, confidence, rationale, source?}) or None.

    source is "vision" (Claude API call) or "aerial_review" (labels from a reviewed aerial-crop file).
    label "other" (court, pool cover, greenhouse, pergola, open carport, no building visible) -> shed class:
    not a dwelling, an obstacle without clearance."""
    e = dict(entry)
    if e["cls"] != AMBIGUOUS:
        return e
    if not result:
        e.update(cls=UNKNOWN, decided_by="none",
                 evidence=e["evidence"] + "; not visually classified (no API key / outside aerial review scope)")
        return e
    src = result.get("source", "vision")
    label, conf = result["label"], float(result["confidence"])
    e["vision_label"], e["vision_confidence"] = label, conf
    vmap = {"garage": GARAGE, "sleepout": SLEEPOUT, "dwelling": SECOND, "other": SHED}
    minc = cfg["buildings"]["vision"]["min_confidence"]
    note = (result.get("rationale") or "").strip()
    likely = cfg["buildings"]["vision"].get("likely_min_confidence", minc)
    if label in vmap and conf >= minc:
        e.update(cls=vmap[label], decided_by=src)
        e["evidence"] += f"; {src}: {label} ({conf:.2f}) {note}".rstrip()
    elif label in ("garage", "sleepout", "other") and conf >= likely:
        e.update(cls=LIKELY, decided_by=src)
        e["evidence"] += f"; {src}: probably {label} ({conf:.2f}, below {minc:.2f}) {note}".rstrip()
    else:
        e.update(cls=UNKNOWN, decided_by=src)
        e["evidence"] += f"; {src}: {label} ({conf:.2f}; below {minc:.2f} or unsure) {note}".rstrip()
    return e


def load_aerial_review(path: str) -> dict:
    """{building_id: {label, confidence, rationale, source}} from a reviewed-labels CSV (if it exists)."""
    if not path or not os.path.exists(path):
        return {}
    df = pd.read_csv(path, dtype={"building_id": str})
    return {r.building_id: {"label": r.label, "confidence": float(r.confidence), "rationale": str(r.note or ""),
                            "source": "aerial_review"} for r in df.itertuples()}


# --------------------------------------------------------------------------------------------- vision ---
VISION_SCHEMA = {
    "type": "object",
    "properties": {
        "label": {"type": "string", "enum": ["garage", "sleepout", "dwelling", "unsure"]},
        "confidence": {"type": "number"},
        "rationale": {"type": "string"},
    },
    "required": ["label", "confidence", "rationale"],
    "additionalProperties": False,
}

VISION_PROMPT = """This is a 2024 aerial photo of a residential site in Auckland, New Zealand (north is up).
The building outlined in RED has a roof plan of about {area:.0f} m². Other buildings on the same site are outlined in yellow.

Classify the RED building as one of:
- garage: vehicle garage, carport, workshop or storage shed (no sign of habitation)
- sleepout: small habitable room without its own kitchen (e.g. studio, bedroom, home office)
- dwelling: a separate self-contained home (a second house, minor dwelling, granny flat or unit)
- unsure: the photo does not let you tell

Clues: driveway or vehicle access leading to a wide door; roof form and size; windows, decks, paths, clotheslines,
outdoor furniture, separate fencing or letterbox; whether it is joined to the main house.
Give confidence from 0 to 1 and a one-sentence rationale."""


class Vision:
    """Claude vision classifier with a SQLite cache. Disabled (returns None) when there is no API key."""

    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.v = cfg["buildings"]["vision"]
        self.db = os.path.join(cfg["storage"]["dir"], "state.sqlite")
        self._lock = threading.Lock()
        with sqlite3.connect(self.db) as c:
            c.execute("""CREATE TABLE IF NOT EXISTS vision (building_id TEXT, model TEXT, prompt_version TEXT,
                         label TEXT, confidence REAL, rationale TEXT, crop TEXT, at TEXT,
                         PRIMARY KEY (building_id, model, prompt_version))""")
        self.key = os.environ.get("ANTHROPIC_API_KEY", "")
        self.budget_hit = False
        self.enabled = bool(self.v.get("enabled") and self.key)
        self.client = None
        if self.enabled:
            import anthropic
            # base_url set explicitly: the container's ANTHROPIC_BASE_URL belongs to the Claude Code harness
            self.client = anthropic.Anthropic(api_key=self.key, base_url=self.v["api_base_url"], max_retries=4)

    def spent(self) -> float:
        with sqlite3.connect(self.db) as c:
            c.execute("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)")
            r = c.execute("SELECT v FROM kv WHERE k='vision_spend_usd'").fetchone()
        return float(r[0]) if r else 0.0

    def _add_spend(self, usage) -> float:
        cost = (usage.input_tokens * self.v["price_in_per_mtok"] + usage.output_tokens * self.v["price_out_per_mtok"]) / 1e6
        with self._lock, sqlite3.connect(self.db) as c:
            c.execute("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)")
            r = c.execute("SELECT v FROM kv WHERE k='vision_spend_usd'").fetchone()
            total = (float(r[0]) if r else 0.0) + cost
            c.execute("INSERT OR REPLACE INTO kv VALUES ('vision_spend_usd', ?)", (str(total),))
        return total

    def cached(self, building_id) -> dict | None:
        with sqlite3.connect(self.db) as c:
            r = c.execute("SELECT label, confidence, rationale FROM vision WHERE building_id=? AND model=? AND prompt_version=?",
                          (str(building_id), self.v["model"], PROMPT_VERSION)).fetchone()
        return {"label": r[0], "confidence": r[1], "rationale": r[2]} if r else None

    def classify(self, building_id, png_path: str, area_m2: float) -> dict | None:
        hit = self.cached(building_id)
        if hit or not self.enabled or not png_path:
            return hit
        if self.spent() >= self.v["budget_usd"]:
            if not self.budget_hit:
                log(f"  vision: budget ${self.v['budget_usd']} reached; remaining ambiguous outlines -> review")
            self.budget_hit, self.enabled = True, False
            return None
        import anthropic
        with open(png_path, "rb") as fh:
            data = base64.standard_b64encode(fh.read()).decode()
        try:
            resp = self.client.beta.messages.create(
                model=self.v["model"], max_tokens=2000,
                betas=["server-side-fallback-2026-07-01"], fallbacks="default",
                output_config={"effort": self.v["effort"], "format": {"type": "json_schema", "schema": VISION_SCHEMA}},
                messages=[{"role": "user", "content": [
                    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": data}},
                    {"type": "text", "text": VISION_PROMPT.format(area=area_m2)}]}])
        except anthropic.AuthenticationError:
            log("  vision: API key rejected; remaining ambiguous outlines -> review")
            self.enabled = False
            return None
        except anthropic.APIStatusError as e:
            log(f"  vision: {building_id} API error {e.status_code}")
            return None
        except anthropic.APIConnectionError:
            log(f"  vision: {building_id} connection error")
            return None
        if getattr(resp, "usage", None) is not None:
            self._add_spend(resp.usage)
        if resp.stop_reason == "refusal":
            out = {"label": "unsure", "confidence": 0.0, "rationale": "model declined"}
        else:
            text = next((b.text for b in resp.content if b.type == "text"), "")
            try:
                out = json.loads(text)
            except ValueError:
                return None
        with self._lock, sqlite3.connect(self.db) as c:
            c.execute("INSERT OR REPLACE INTO vision VALUES (?,?,?,?,?,?,?,datetime('now'))",
                      (str(building_id), self.v["model"], PROMPT_VERSION, out["label"], float(out["confidence"]),
                       out.get("rationale", ""), png_path))
        return out


# ------------------------------------------------------------------------------------------- pipeline ---
def _gpkg(cfg):
    return os.path.join(cfg["storage"]["dir"], f"{area_slug(cfg)}.gpkg")


def fetch_addresses(cfg: dict, workers: int = 12) -> gpd.GeoDataFrame:
    """LINZ NZ Addresses points on each site (cached per request; layer written once)."""
    import pyogrio
    from .ingest import TO_NZTM, TO_WGS, Ingest
    gp = _gpkg(cfg)
    if "addresses" in [l[0] for l in pyogrio.list_layers(gp)]:
        return gpd.read_file(gp, layer="addresses")
    log("  LINZ NZ Addresses per site")
    ing = Ingest(cfg)
    sites = gpd.read_file(gp, layer="sites")
    layer = cfg["sources"]["linz_layers"]["addresses"]
    buf = cfg["buildings"]["address_buffer_m"]

    def one(r):
        g = r.geometry
        pt = g.representative_point()
        lon, lat = TO_WGS(pt.x, pt.y)
        minx, miny, maxx, maxy = g.bounds
        radius = min(1000, int(math.hypot(maxx - minx, maxy - miny) / 2 + 15))
        feats = ing.linz(layer, lon, lat, radius)
        zone = g.buffer(buf)
        rows = []
        for f in feats:
            p = f["properties"]
            if (p.get("address_lifecycle") or "Current") != "Current" or p.get("is_land") is False:
                continue
            x, y = TO_NZTM(*f["geometry"]["coordinates"][:2])
            if zone.contains(Point(x, y)):
                rows.append({"site_id": r.site_id, "address_id": p.get("address_id"), "full_address": p.get("full_address"),
                             "unit": p.get("unit"), "suffix": p.get("address_number_suffix"), "x": x, "y": y})
        return rows

    rows, errors = [], 0
    with ThreadPoolExecutor(workers) as ex:
        futs = [ex.submit(one, r) for r in sites.itertuples()]
        for i, f in enumerate(as_completed(futs)):
            try:
                rows += f.result()
            except Exception as e:  # noqa: BLE001
                errors += 1
                if errors == 1:
                    log(f"    first address lookup error: {str(e)[:150]}")
            if i % 2000 == 0:
                log(f"    addresses {i:,}/{len(sites):,}")
    if errors > max(10, cfg["sources"]["max_lookup_error_share"] * len(sites)):
        raise RuntimeError(f"LINZ addresses: {errors:,}/{len(sites):,} lookups failed (LINZ_API_KEY set?); layer not written")
    df = pd.DataFrame(rows, columns=["site_id", "address_id", "full_address", "unit", "suffix", "x", "y"]).drop_duplicates(
        ["site_id", "address_id"])
    out = gpd.GeoDataFrame(df.drop(columns=["x", "y"]), geometry=gpd.points_from_xy(df.x, df.y), crs=2193)
    out.to_file(gp, layer="addresses", driver="GPKG")
    ing.state.record_source("addresses", ing.slug, f"LINZ layer {layer}", len(out), {"errors": errors})
    log(f"  addresses: {len(out):,} points on {out['site_id'].nunique():,} sites ({errors} lookup errors)")
    return out


def run_classify(cfg: dict, workers: int = 4) -> gpd.GeoDataFrame:
    from .aerial import crop
    log(f"Building classification: {cfg['area']['name']}")
    gp = _gpkg(cfg)
    sites = gpd.read_file(gp, layer="sites")
    bld = gpd.read_file(gp, layer="buildings")
    addrs = fetch_addresses(cfg)
    n_addr = addrs.groupby("site_id")["address_id"].nunique().to_dict()
    zones = gpd.read_file(gp, layer="zone")
    roads = [g for g in zones[zones["ZONE"] == ROAD].geometry]
    road_tree = STRtree(roads) if roads else None
    tol = cfg["placement"]["road_frontage_tolerance_m"]
    from shapely import wkt as shp_wkt
    by_site = {sid: grp for sid, grp in bld.groupby("site_id")}

    entries, geoms, context = [], {}, {}
    for s in sites.itertuples():
        grp = by_site.get(s.site_id)
        if grp is None:
            continue
        council = shp_wkt.loads(s.council_wkt)
        front = road_frontage(s.geometry, council, roads, road_tree, tol)
        access = council.difference(s.geometry.buffer(0.5))          # shared access lots / common driveway
        outl = [{"building_id": r.building_id, "area_m2": r.area_m2, "geometry": r.geometry, "use": r.use}
                for r in grp.itertuples()]
        for e in classify_geometry(outl, n_addr.get(s.site_id, 0), front, access, cfg):
            e["site_id"] = s.site_id
            entries.append(e)
        for r in grp.itertuples():
            geoms[r.building_id] = r.geometry
            context[r.building_id] = [g for g in grp.geometry if g is not r.geometry]

    vis = Vision(cfg)
    reviewed = load_aerial_review(cfg["buildings"].get("aerial_review_file", "").format(slug=area_slug(cfg)))
    for e in entries:
        e["building_id"] = str(e["building_id"])
    geoms = {str(k): v for k, v in geoms.items()}
    context = {str(k): v for k, v in context.items()}
    amb = [e for e in entries if e["cls"] == AMBIGUOUS and e["building_id"] not in reviewed]
    log(f"  aerial review labels: {len(reviewed):,} ({sum(1 for e in entries if e['building_id'] in reviewed):,} used)")
    log(f"  {len(entries):,} outlines; {len(amb):,} ambiguous -> "
        + ("vision model" if vis.enabled else "review (no ANTHROPIC_API_KEY: vision unavailable)"))
    results = {}
    if vis.enabled:
        def one(e):
            path = crop(geoms[e["building_id"]], e["building_id"], cfg, context[e["building_id"]])
            return e["building_id"], vis.classify(e["building_id"], path, e["area_m2"])

        with ThreadPoolExecutor(cfg["buildings"]["vision"]["workers"]) as ex:
            futs = [ex.submit(one, e) for e in amb]
            for i, f in enumerate(as_completed(futs)):
                bid, res = f.result()
                results[bid] = res
                if i % 200 == 0:
                    log(f"    vision {i:,}/{len(amb):,}")
    else:
        for e in amb:                                   # still use anything cached from an earlier keyed run
            results[e["building_id"]] = vis.cached(e["building_id"])
    results.update(reviewed)
    final = [apply_vision(e, results.get(e["building_id"]), cfg) for e in entries]
    df = pd.DataFrame(final)
    df["n_addresses"] = df["site_id"].map(n_addr).fillna(0).astype(int)
    out = gpd.GeoDataFrame(df, geometry=[geoms[b] for b in df["building_id"]], crs=2193)
    out.to_file(gp, layer="building_class", driver="GPKG")
    print("\nBuilding classes:")
    print(pd.crosstab(out["cls"], out["decided_by"], margins=True).to_string())
    return out
