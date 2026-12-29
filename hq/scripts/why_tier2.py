"""Why Tier 2: for every Tier 2 site, the first Tier 1 rule it fails and how many Tier 1 rules it fails.

    python3 scripts/why_tier2.py [--ref <project-ref>] [--dry-run]

Run from hq/. Reads ../granny-site-finder/output/auckland_tier1_tier2_deduped.csv (the scan's placement figures) and
the Tier 1 preset in ../granny-site-finder/config/defaults.yaml (presets.tier1), so the thresholds are the scanner's own,
not copies. Rules are checked in the order of lib/tier2.ts T2_REASONS. Missing figures count as a fail, exactly as in
granny-site-finder gsf/grannyflat/tiers.py meets(). For each product that fits (3-bed, 2-bed) the failed rules are
listed; the product with the fewest fails is reported (tie: 3-bed). Writes sites.t2_reason / t2_fail_count with
SUPABASE_ACCESS_TOKEN (Management API SQL); --dry-run prints the counts only.
"""
import argparse, json, math, os, sys, time, urllib.request
import pandas as pd, yaml

HERE = os.path.dirname(os.path.abspath(__file__))
GSF = os.path.join(HERE, "../../granny-site-finder")
ORDER = ["clearance", "coverage", "parcel", "slope", "hazard", "rear_yard", "access"]   # = lib/tier2.ts T2_REASONS


def num(v, default):
    try:
        x = float(v)
        return default if math.isnan(x) else x
    except (TypeError, ValueError):
        return default


def truthy(v) -> bool:
    return v is True or str(v).strip().lower() in ("true", "1")


def fails(row, key: str, site_m2: float, pre: dict) -> list[str]:
    out = []
    if num(row.get(f"{key}_clearance_m"), -1) < pre["min_clearance_m"]: out.append("clearance")
    if num(row.get(f"{key}_coverage"), 9) > pre["max_coverage"]: out.append("coverage")
    if site_m2 < pre["min_parcel_m2"]: out.append("parcel")
    if num(row.get(f"{key}_slope_mean"), 9) > pre["max_mean_slope"]: out.append("slope")
    if num(row.get(f"{key}_hazard_m"), -1) < pre["min_hazard_distance_m"]: out.append("hazard")
    if pre.get("rear_yard_only") and not truthy(row.get(f"{key}_rear_yard")): out.append("rear_yard")
    acc = num(row.get(f"{key}_access_m"), -1)
    if (acc < 0) if pre.get("crane_ok") else (acc < pre["min_access_m"]): out.append("access")
    return out


def why(row, pre: dict, products: list[str]):
    """(first failed rule, number failed) for the product with the fewest fails, or (None, 0) if none fits."""
    site_m2 = num(row.get("site_m2"), 0)
    best = None
    for key in products:
        if not truthy(row.get(f"{key}_fits")):
            continue
        f = fails(row, key, site_m2, pre)
        if best is None or len(f) < len(best):
            best = f
    if best is None:
        return None, 0
    return (best[0] if best else None), len(best)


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
        time.sleep(2 * (attempt + 1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ref")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    cfg = yaml.safe_load(open(os.path.join(GSF, "config/defaults.yaml")))
    pre = cfg["presets"]["tier1"]
    products = ["3bed", "2bed"]
    df = pd.read_csv(os.path.join(GSF, "output/auckland_tier1_tier2_deduped.csv"), dtype={"site_id": str}, low_memory=False)
    rows, odd = [], {"tier1_with_fails": 0, "tier2_without_fail": 0}
    for _, r in df.iterrows():
        reason, n = why(r.to_dict(), pre, products)
        if r["tier"] == "tier1":
            odd["tier1_with_fails"] += n > 0
            rows.append({"site_id": r["site_id"], "reason": None, "n": None})
        else:
            if not reason:
                odd["tier2_without_fail"] += 1
            rows.append({"site_id": r["site_id"], "reason": reason, "n": n})
    t2 = [x for x in rows if x["n"] is not None]
    by = pd.Series([x["reason"] or "none" for x in t2]).value_counts()
    nfail = pd.Series([x["n"] for x in t2]).value_counts().sort_index()
    only = pd.Series([x["reason"] for x in t2 if x["n"] == 1]).value_counts()   # one rule away from Tier 1
    print(json.dumps({"tier2": len(t2), "first_rule": by.to_dict(), "rules_failed": {int(k): int(v) for k, v in nfail.items()},
                      "fails_only_this_rule": only.to_dict(), "checks": odd}, indent=1))
    if a.dry_run or not a.ref:
        return
    for i in range(0, len(rows), 3000):
        batch = json.dumps(rows[i:i + 3000]).replace("'", "''")
        sql(a.ref, f"""update sites s set t2_reason = x.reason, t2_fail_count = x.n
                       from jsonb_to_recordset('{batch}'::jsonb) as x(site_id text, reason text, n smallint)
                       where s.site_id = x.site_id and (s.t2_reason is distinct from x.reason or s.t2_fail_count is distinct from x.n)""")
        print(f"  saved {min(i + 3000, len(rows))}/{len(rows)}", file=sys.stderr)


if __name__ == "__main__":
    main()
