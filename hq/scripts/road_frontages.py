"""Add named road frontages to every site plan, so corner sections can label every street they front.

    python3 scripts/road_frontages.py --ref <project-ref> [--limit N] [--workers 12] [--sites id,id] [--dry-run]

Run from hq/. Needs LINZ_API_KEY (or a proxy that adds the LINZ key) and a Supabase access token for --ref
(SUPABASE_ACCESS_TOKEN; Management API SQL, same as import-sites).

For each site in site_plans:
  1. Work out the plan's NZTM origin. Plans are stored relative to the parcel centroid; the site's point (nztm_x/y in
     the deduped CSV) is the parcel's representative point, which shapely recomputes from the relative ring, so
     origin = site point - representative point of the relative ring (within ~0.5 m: both are rounded).
  2. Fetch the named road sections near the site from LINZ "NZ Addresses: Road Sections" (layer 123109) with the
     point query API. Every response is cached under ../granny-site-finder/data/linz_roads/.
  3. A parcel edge fronts a road when that road's centreline is on the outside of the edge, within
     MAX_CENTRELINE_M of its midpoint, and roughly parallel (within MAX_ANGLE_DEG). Each edge takes the nearest such road.
  4. plan.roads = [{"name": "Gardner Avenue", "edges": [i, ...], "length": metres}], longest frontage first.
     Edge i runs from parcel[i] to parcel[i + 1].
"""
import argparse, csv, json, math, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import nearest_points
from pyproj import Transformer

LAYER = 123109                 # LINZ NZ Addresses: Road Sections (named road centrelines)
MAX_CENTRELINE_M = 30.0        # edge midpoint to road centreline (road reserves are ~20 m wide; centreline ~10 m out)
MAX_ANGLE_DEG = 35.0           # edge vs road direction
MIN_EDGE_M = 2.0               # ignore tiny kinks
# pedestrian and service ways named generically in LINZ: not a street frontage, never labelled
NOT_STREETS = {"accessway", "walkway", "pedestrian accessway", "service lane", "service road", "private road", "unnamed", "cycleway"}
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, "../../granny-site-finder/data/linz_roads")
CSV = os.path.join(HERE, "../../granny-site-finder/output/auckland_tier1_tier2_deduped.csv")
TO_NZTM = Transformer.from_crs(4326, 2193, always_xy=True)


def sql(ref: str, query: str):
    tok = os.environ.get("SUPABASE_ACCESS_TOKEN", "")
    req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{ref}/database/query", method="POST",
                                 data=json.dumps({"query": query}).encode(),
                                 headers={"Authorization": f"Bearer {tok}", "content-type": "application/json"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.loads(r.read() or b"[]")
        except urllib.error.HTTPError as e:
            if e.code < 500 or attempt == 4:
                raise SystemExit(f"SQL failed {e.code}: {e.read()[:300]}")
        except urllib.error.URLError:
            if attempt == 4:
                raise
        time.sleep(2 * (attempt + 1))


def linz_roads(site_id: str, lon: float, lat: float, radius: int) -> list:
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, f"{site_id}_{radius}.json")
    if os.path.exists(path):
        return json.load(open(path))
    q = urllib.parse.urlencode({"layer": LAYER, "x": round(lon, 7), "y": round(lat, 7), "radius": radius, "max_results": 50,
                                "geometry": "true", "with_field_names": "true"})
    key = os.environ.get("LINZ_API_KEY", "proxy-injected")
    req = urllib.request.Request(f"https://data.linz.govt.nz/services/query/v1/vector.json?{q}", headers={"Authorization": f"key {key}"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.loads(r.read())
            break
        except Exception:
            if attempt == 5:
                raise
            time.sleep(2 ** attempt)
    layer = data["vectorQuery"]["layers"][str(LAYER)]
    if "error" in layer:
        raise RuntimeError(layer["error"])
    feats = [{"name": f["properties"].get("full_road_name") or "", "is_land": f["properties"].get("is_land", True), "geometry": f["geometry"]}
             for f in layer.get("features", [])]
    json.dump(feats, open(path, "w"))
    return feats


def lines_local(feats: list, ox: float, oy: float):
    out = []
    for f in feats:
        g, name = f["geometry"], f["name"].strip()
        if not name or not g or f.get("is_land") is False or name.lower() in NOT_STREETS:
            continue
        parts = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"] if g["type"] == "MultiLineString" else []
        for coords in parts:
            pts = [TO_NZTM.transform(x, y) for x, y in coords]
            if len(pts) >= 2:
                out.append((name, LineString([(x - ox, y - oy) for x, y in pts])))
    return out


def frontages(parcel: list, roads: list) -> list:
    poly = Polygon(parcel)
    if not poly.is_valid:
        poly = poly.buffer(0)
    ccw = Polygon(parcel).exterior.is_ccw
    by_name: dict[str, dict] = {}
    for i in range(len(parcel) - 1):
        (ax, ay), (bx, by) = parcel[i], parcel[i + 1]
        L = math.hypot(bx - ax, by - ay)
        if L < MIN_EDGE_M:
            continue
        ux, uy = (bx - ax) / L, (by - ay) / L
        nx, ny = (uy, -ux) if ccw else (-uy, ux)          # outward normal
        mid = Point((ax + bx) / 2, (ay + by) / 2)
        best = None
        for name, line in roads:
            d = line.distance(mid)
            if d > MAX_CENTRELINE_M:
                continue
            cp = nearest_points(line, mid)[0]
            vx, vy = cp.x - mid.x, cp.y - mid.y
            if d > 0.5 and (vx * nx + vy * ny) / d < 0.5:   # road must be in front of the edge, not behind or beside it
                continue
            if poly.contains(cp):                            # centreline inside the lot: not a frontage
                continue
            s = line.project(cp)
            p0, p1 = line.interpolate(max(0, s - 3)), line.interpolate(min(line.length, s + 3))
            rl = math.hypot(p1.x - p0.x, p1.y - p0.y) or 1
            cos = abs(((p1.x - p0.x) * ux + (p1.y - p0.y) * uy) / rl)
            if cos < math.cos(math.radians(MAX_ANGLE_DEG)):
                continue
            if best is None or d < best[0]:
                best = (d, name)
        if best:
            r = by_name.setdefault(best[1], {"name": best[1], "edges": [], "length": 0.0})
            r["edges"].append(i)
            r["length"] = round(r["length"] + L, 1)
    return sorted(by_name.values(), key=lambda r: -r["length"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ref", required=True)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--sites", default="")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    pts = {r["site_id"]: r for r in csv.DictReader(open(CSV))}
    where = f"where p.site_id in ({','.join(repr(s) for s in a.sites.split(','))})" if a.sites else ""
    rows = []
    last = ""
    while True:   # page through plans (parcel ring only)
        cond = f"{'and' if where else 'where'} p.site_id > '{last}'"
        page = sql(a.ref, f"select p.site_id, p.plan->'parcel' as parcel from site_plans p {where} {cond} order by p.site_id limit 5000")
        if not page:
            break
        rows += page
        last = page[-1]["site_id"]
        if a.limit and len(rows) >= a.limit:
            rows = rows[:a.limit]
            break
    print(f"{len(rows)} plans", file=sys.stderr)

    def work(r):
        sid, parcel = r["site_id"], r["parcel"]
        p = pts.get(sid)
        if not p or not parcel or len(parcel) < 4:
            return sid, None
        rp = Polygon(parcel).representative_point()
        ox, oy = float(p["nztm_x"]) - rp.x, float(p["nztm_y"]) - rp.y
        reach = max(math.hypot(x - rp.x, y - rp.y) for x, y in parcel) + MAX_CENTRELINE_M + 10
        radius = int(min(400, math.ceil(reach / 10) * 10))
        feats = linz_roads(sid, float(p["lon"]), float(p["lat"]), radius)
        return sid, frontages(parcel, lines_local(feats, ox, oy))

    done, results, t0 = 0, {}, time.time()
    with ThreadPoolExecutor(a.workers) as ex:
        for sid, fr in ex.map(work, rows):
            done += 1
            if fr is not None:
                results[sid] = fr
            if done % 500 == 0:
                print(f"  {done}/{len(rows)} ({time.time() - t0:.0f}s)", file=sys.stderr)
    n_any = sum(1 for v in results.values() if v)
    n_corner = sum(1 for v in results.values() if len(v) >= 2)
    print(f"frontage found: {n_any}/{len(results)}; corner (2+ streets): {n_corner}", file=sys.stderr)
    if a.dry_run:
        for sid in list(results)[:20]:
            print(sid, json.dumps(results[sid]))
        return
    items = list(results.items())
    for i in range(0, len(items), 2000):
        batch = json.dumps([{"site_id": s, "roads": v} for s, v in items[i:i + 2000]]).replace("'", "''")
        sql(a.ref, f"""update site_plans p set plan = p.plan || jsonb_build_object('roads', x.roads)
                       from jsonb_to_recordset('{batch}'::jsonb) as x(site_id text, roads jsonb) where p.site_id = x.site_id""")
        print(f"  saved {min(i + 2000, len(items))}/{len(items)}", file=sys.stderr)


if __name__ == "__main__":
    main()
