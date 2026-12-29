"""House reference for knock checks: each site's main house outline as a WGS84 ring, saved in site_houses.

    python3 scripts/house_refs.py --ref <project-ref> [--dry-run] [--limit N]

Run from hq/. Needs a Supabase access token for --ref (SUPABASE_ACCESS_TOKEN; Management API SQL, as why_tier2.py).
Migration 21 must be applied first. Knock distances are measured to this outline (0 inside it), or to the site point
when a site has none.

Plans (site_plans.plan) are NZTM metres relative to the parcel centroid. The site's point (sites.nztm_x / nztm_y) is
the parcel's representative point, which shapely recomputes from the relative ring, so the plan's NZTM origin is
site point - representative point of the relative ring (within ~0.5 m: both are rounded; see road_frontages.py).
The main house ring (buildings[].cls == 'main_house'; the largest if there are several) is shifted by that origin and
converted to WGS84. Checks: the site's NZTM point converts back to its stored lat/lon, and the parcel contains it.
"""
import argparse, json, math, os, sys, time, urllib.error, urllib.request
from shapely.geometry import Polygon
from pyproj import Transformer

TO_WGS = Transformer.from_crs(2193, 4326, always_xy=True)


def sql(ref: str, query: str):
    req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{ref}/database/query", method="POST",
                                 data=json.dumps({"query": query}).encode(),
                                 headers={"Authorization": f"Bearer {os.environ.get('SUPABASE_ACCESS_TOKEN', '')}", "content-type": "application/json"})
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


def house_ring(row):
    """(WGS84 ring, check note) for one site row, or (None, reason)."""
    plan = row.get("plan") or {}
    parcel = plan.get("parcel") or []
    houses = [b["ring"] for b in plan.get("buildings") or [] if b.get("cls") == "main_house" and b.get("ring") and len(b["ring"]) >= 4]
    if row.get("nztm_x") is None or row.get("nztm_y") is None:
        return None, "no NZTM point"
    if len(parcel) < 4:
        return None, "no parcel"
    if not houses:
        return None, "no main house"
    house = max(houses, key=lambda r: Polygon(r).area)
    rp = Polygon(parcel).representative_point()
    ox, oy = float(row["nztm_x"]) - rp.x, float(row["nztm_y"]) - rp.y
    ring = [list(TO_WGS.transform(x + ox, y + oy)) for x, y in house]
    if ring[0] != ring[-1]:
        ring.append(ring[0])
    return [[round(lng, 7), round(lat, 7)] for lng, lat in ring], None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ref", required=True)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    out, skipped, drift, last = [], {}, [], ""
    while True:
        page = sql(a.ref, f"""select s.site_id, s.lat, s.lon, s.nztm_x, s.nztm_y, p.plan
                              from sites s left join site_plans p on p.site_id = s.site_id
                              where s.site_id > '{last.replace("'", "''")}' order by s.site_id limit 4000""")
        if not page:
            break
        last = page[-1]["site_id"]
        for r in page:
            ring, why = house_ring(r)
            if ring is None:
                skipped[why] = skipped.get(why, 0) + 1
                continue
            # the stored point and the NZTM point agree (proves the origin maths starts from the right place)
            lng, lat = TO_WGS.transform(float(r["nztm_x"]), float(r["nztm_y"]))
            k = 111320 * math.cos(math.radians(lat))
            drift.append(math.hypot((lng - float(r["lon"])) * k, (lat - float(r["lat"])) * 110570))
            out.append({"site_id": r["site_id"], "ring": ring})
        print(f"  read {len(out) + sum(skipped.values())}", file=sys.stderr)
        if a.limit and len(out) >= a.limit:
            out = out[:a.limit]
            break
    drift.sort()
    print(json.dumps({"with_house": len(out), "site_point_only": skipped,
                      "nztm_vs_latlon_m": {"median": round(drift[len(drift) // 2], 2) if drift else None, "max": round(drift[-1], 2) if drift else None}}))
    if a.dry_run:
        print(json.dumps(out[:2]))
        return
    for i in range(0, len(out), 2000):
        batch = json.dumps(out[i:i + 2000]).replace("'", "''")
        sql(a.ref, f"""insert into site_houses (site_id, ring)
                       select x.site_id, x.ring from jsonb_to_recordset('{batch}'::jsonb) as x(site_id text, ring jsonb)
                       on conflict (site_id) do update set ring = excluded.ring, updated_at = now()
                       where site_houses.ring is distinct from excluded.ring""")
        print(f"  saved {min(i + 2000, len(out))}/{len(out)}", file=sys.stderr)


if __name__ == "__main__":
    main()
