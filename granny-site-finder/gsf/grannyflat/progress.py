"""Live progress counter: writes PROGRESS.md (Tier 1 count + per-area table) and commits/pushes it.

Read-only with respect to the runs: it reads run logs, placement checkpoints and the area GeoPackages, never
writes to them, and is meant to be started at the lowest CPU priority (nice 19).

  python -m gsf.grannyflat.progress --watch henderson=data/grannyflat_v5.log \
      --watch west_auckland=data/grannyflat_wa.log --every 1800 [--once] [--no-git]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pandas as pd

from .config import area_slug, load

NZ = ZoneInfo("Pacific/Auckland")
STAGES = ["M1 ingest", "Building classification", "M4 rent join", "M2 rules", "M3 placement"]
# share of total run time per stage (rough, from the Henderson run); only used for "% done" and the ETA
WEIGHTS = {"M1 ingest": 0.45, "Building classification": 0.22, "M4 rent join": 0.02, "M2 rules": 0.03,
           "M3 placement": 0.28}
_TS = re.compile(r"^(\d\d):(\d\d):(\d\d) ")
_FRAC = re.compile(r"(LINZ per-site|addresses) ([\d,]+)/([\d,]+)")


def _log_events(path: str):
    """[(utc datetime, line)] with day roll-over handled (log stamps are HH:MM:SS UTC)."""
    if not os.path.exists(path):
        return []
    day = datetime.fromtimestamp(os.path.getctime(path), timezone.utc).date()
    out, last = [], None
    with open(path, errors="replace") as fh:
        for line in fh:
            m = _TS.match(line)
            if not m:
                continue
            t = datetime(day.year, day.month, day.day, int(m[1]), int(m[2]), int(m[3]), tzinfo=timezone.utc)
            if last and t < last - timedelta(hours=1):
                day += timedelta(days=1)
                t += timedelta(days=1)
            last = t
            out.append((t, line.rstrip()))
    return out


def _read(gpkg: str, layer: str, cols=None):
    import pyogrio
    try:
        return pyogrio.read_dataframe(gpkg, layer=layer, read_geometry=False, columns=cols)
    except Exception:  # noqa: BLE001  (layer missing or being rewritten)
        return None


def _tiers(rules: pd.DataFrame, placed: pd.DataFrame, cfg: dict) -> tuple[int, int]:
    """Tier 1 / Tier 2 counts via gsf.grannyflat.tiers (same logic as the leads export)."""
    from .tiers import tiers
    m = rules[rules["status"] == "pass"].merge(placed, on="site_id")
    if m.empty:
        return 0, 0
    t = tiers(m, cfg)["tier"]
    return int((t == "tier1").sum()), int((t == "tier2").sum())


def area_status(key: str, log_path: str, state: dict) -> dict:
    cfg = load(area=key)
    slug, d = area_slug(cfg), cfg["storage"]["dir"]
    gpkg = os.path.join(d, f"{slug}.gpkg")
    ckpt = os.path.join(d, f"{slug}_place.jsonl")
    ev = _log_events(log_path)
    now = datetime.now(timezone.utc)
    row = {"area": cfg["area"]["name"], "processed": 0, "total": None, "tier1": 0, "tier2": 0, "likely": 0,
           "review": 0, "fail": 0, "pct": 0.0, "eta": None, "stage": "not started"}

    # current stage = last stage header in the log; stages before the first one logged count as done
    stage, stage_t0, first_stage = None, None, None
    for t, line in ev:
        for s in STAGES:
            if s in line:
                stage, stage_t0 = s, t
                first_stage = first_stage or s
    frac, frac_t = None, None
    for t, line in ev:
        if stage_t0 and t >= stage_t0:
            m = _FRAC.search(line)
            if m:
                frac = (int(m[2].replace(",", "")), int(m[3].replace(",", "")))
                frac_t = t
            m = re.search(r"council_sites: ([\d,]+) rows", line)
            if m:
                row["total"] = int(m[1].replace(",", ""))

    sites = _read(gpkg, "sites", ["site_id"])
    if sites is None:                     # written at the end of ingest; council_sites exists from the start
        sites = _read(gpkg, "council_sites", ["PROPERTYID"])
    if sites is not None:
        row["total"] = len(sites)
    elif frac and stage == "M1 ingest":
        row["total"] = frac[1]
    rules = _read(gpkg, "rules", ["site_id", "status", "site_area_m2", "coverage_3bed", "coverage_2bed"])
    rules_ok = rules is not None and stage in ("M3 placement", None)

    placed = pd.DataFrame()
    if os.path.exists(ckpt):
        rows = []
        with open(ckpt) as fh:
            for line in fh:
                try:
                    rows.append(json.loads(line)[0])
                except ValueError:
                    pass
        if rows:
            placed = pd.DataFrame(rows).drop_duplicates("site_id")

    if rules_ok:
        c = rules["status"].value_counts()
        row.update(likely=int(c.get("likely", 0)), review=int(c.get("review", 0)), fail=int(c.get("fail", 0)))
        todo = int((rules["status"] != "fail").sum())
        n_placed = int(placed["site_id"].isin(rules.loc[rules["status"] != "fail", "site_id"]).sum()) if len(placed) else 0
        row["processed"] = row["fail"] + n_placed
        row["total"] = len(rules)
        if len(placed):
            row["tier1"], row["tier2"] = _tiers(rules, placed, cfg)
        frac = (n_placed, todo)
        frac_t = now
        if n_placed >= todo:      # placement finished: the results layer is final (includes OLFP_NEAR reviews)
            res = _read(gpkg, "results")
            if res is not None and len(res) == len(rules):
                from .tiers import tiers
                c = res["status"].value_counts()
                row.update(likely=int(c.get("likely", 0)), review=int(c.get("review", 0)), fail=int(c.get("fail", 0)))
                t = tiers(res, cfg)["tier"]
                row["tier1"], row["tier2"] = int((t == "tier1").sum()), int((t == "tier2").sum())

    # % done and ETA
    order = STAGES.index(stage) if stage else -1
    start = STAGES.index(first_stage) if first_stage else 0
    w_total = sum(WEIGHTS[s] for s in STAGES[start:])
    w_done = sum(WEIGHTS[s] for s in STAGES[start:order]) if order >= 0 else 0.0
    within = (frac[0] / frac[1]) if frac and frac[1] else 0.0
    if stage:
        w_done += WEIGHTS[stage] * within
    pct = 100 * w_done / w_total if w_total else 0.0
    leads = os.path.join("output", f"{slug}_leads.csv")
    done = (stage == "M3 placement" and frac and frac[0] >= frac[1] and os.path.exists(leads)
            and os.path.exists(ckpt) and os.path.getmtime(leads) >= os.path.getmtime(ckpt))
    row["pct"] = 100.0 if done else round(min(pct, 99.9), 1)
    label = {"M1 ingest": "1/5 LINZ lookups", "Building classification": "2/5 address lookups + classes",
             "M4 rent join": "3/5 rents", "M2 rules": "4/5 rules", "M3 placement": "5/5 placement"}.get(stage, stage)
    row["stage"] = "done" if done else (f"{label} {frac[0]:,}/{frac[1]:,}" if stage and frac else (label or "not started"))

    # ETA: rate of the current stage (progress since the previous update, else since the stage started)
    prev = state.get(key)
    if not done and stage and frac and frac[0]:
        if prev and prev.get("stage") == stage and frac[0] > prev["n"]:
            rate = (frac[0] - prev["n"]) / max(1.0, (now - datetime.fromisoformat(prev["t"])).total_seconds())
        else:
            base = 0
            for _, line in ev:
                m = re.search(r"([\d,]+) already placed", line)
                if m and stage == "M3 placement":
                    base = int(m[1].replace(",", ""))
            rate = (frac[0] - base) / max(1.0, ((frac_t or now) - stage_t0).total_seconds())
        if rate > 0:
            stage_left = (frac[1] - frac[0]) / rate
            stage_total = frac[1] / rate
            later = sum(WEIGHTS[s] for s in STAGES[order + 1:]) / WEIGHTS[stage] * stage_total
            row["eta"] = now + timedelta(seconds=stage_left + later)
        state[key] = {"stage": stage, "n": frac[0], "t": now.isoformat()}
    return row


def render(rows: list[dict]) -> str:
    nz = lambda t: t.astimezone(NZ).strftime("%a %d %b %H:%M") if t else "—"  # noqa: E731
    now = datetime.now(timezone.utc)
    lines = [f"# TIER 1 SITES SO FAR: {sum(r['tier1'] for r in rows):,}", ""]
    lines.append("| Area | Sites processed / total | Tier 1 | Tier 2 | Likely | Review | Fail | % done | "
                 "Current stage | Est. finish (NZ) | Last updated (NZ) |")
    lines.append("|---|---|---:|---:|---:|---:|---:|---:|---|---|---|")
    for r in rows:
        tot = f"{r['total']:,}" if r["total"] else "?"
        eta = "done" if r["pct"] >= 100 else ("~" + nz(r["eta"]) if r["eta"] else "—")
        lines.append(f"| {r['area']} | {r['processed']:,} / {tot} | {r['tier1']:,} | {r['tier2']:,} | "
                     f"{r['likely']:,} | {r['review']:,} | {r['fail']:,} | {r['pct']:.1f}% | {r['stage']} | {eta} | {nz(now)} |")
    lines += ["",
              "- *Processed* = sites with a final answer: failed at the rules stage, or run through placement.",
              "- *Tier 1* = `presets.tier1` (clearance ≥ 0.5 m, rear yard, coverage ≤ 45%, parcel ≥ 500 m², mean slope "
              "≤ 1:8, hazard ≥ 3 m, narrow access OK with a crane); *Tier 2* = `presets.tier2` (pass + a flat fits within "
              "the standard filters) minus Tier 1. Pass sites only, excluding fits within 3 m of an overland flow path.",
              "- Likely / review / fail come from the rules stage (blank until it has run for that area).",
              "- Finish times are estimates from the current stage's rate; % done is weighted by stage.",
              "- Updated automatically every 30 minutes while the runs are going; an hourly check-in restarts the run "
              "or this counter if either has stopped (logged below)."]
    ev_path = "data/grannyflat/progress_events.jsonl"
    if os.path.exists(ev_path):
        evs = []
        with open(ev_path) as fh:
            for line in fh:
                try:
                    evs.append(json.loads(line))
                except ValueError:
                    pass
        if evs:
            lines += ["", "## Restarts", ""]
            for e in evs[-20:]:
                t = datetime.fromisoformat(e["t"].replace("Z", "+00:00"))
                lines.append(f"- {nz(t)} NZ — {e['event']}")
    return "\n".join(lines) + "\n"


def _git(*args):
    for _ in range(5):
        r = subprocess.run(["git", *args], capture_output=True, text=True)
        if r.returncode == 0 or "index.lock" not in r.stderr:
            return r
        time.sleep(3)
    return r


def publish(path: str):
    _git("add", path)
    r = _git("commit", "--only", path, "-m", "Update PROGRESS.md (automatic)")
    if r.returncode == 0:
        branch = _git("rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
        for i in range(4):
            if _git("push", "-q", "origin", branch).returncode == 0:
                break
            time.sleep(2 ** (i + 1))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--watch", action="append", required=True, help="area_key=log_path")
    ap.add_argument("--every", type=int, default=1800)
    ap.add_argument("--max-hours", type=float, default=24)
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--no-git", action="store_true")
    ap.add_argument("--out", default="PROGRESS.md")
    a = ap.parse_args(argv)
    watches = [w.split("=", 1) for w in a.watch]
    state_path = os.path.join(load()["storage"]["dir"], "progress_state.json")
    t_end = time.time() + a.max_hours * 3600
    while True:
        state = json.load(open(state_path)) if os.path.exists(state_path) else {}
        rows = []
        for key, log_path in watches:
            try:
                rows.append(area_status(key, log_path, state))
            except Exception as e:  # noqa: BLE001  never let the counter crash
                rows.append({"area": key, "processed": 0, "total": None, "tier1": 0, "tier2": 0, "likely": 0,
                             "review": 0, "fail": 0, "pct": 0.0, "eta": None, "stage": f"error: {str(e)[:80]}"})
        json.dump(state, open(state_path, "w"))
        with open(a.out, "w") as fh:
            fh.write(render(rows))
        if not a.no_git:
            publish(a.out)
        if a.once or all(r["pct"] >= 100 for r in rows) or time.time() > t_end:
            return 0
        time.sleep(a.every)


if __name__ == "__main__":
    raise SystemExit(main())
