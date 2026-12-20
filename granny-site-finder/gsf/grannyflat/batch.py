"""Run several areas end to end, one after another, and publish each area's leads CSV when it is exported.

  python -m gsf.grannyflat.batch west_auckland north_shore central east south

Every stage is resumable (GeoPackage layers and the LINZ HTTP cache are reused, placement has a checkpoint), so
re-running the batch after a crash or container restart carries on where it stopped. An area is skipped once
its done-marker (<storage>/<slug>.done) exists. Each area logs to log_path(key).
"""
from __future__ import annotations

import os
import subprocess
import sys
import time

from ..scan import log
from .config import area_slug, load

STAGES = ["ingest", "classify", "rents", "rules", "place", "export"]
AREAS = ["west_auckland", "north_shore", "central", "east", "south"]
_LOGS = {"henderson": "data/grannyflat_v5.log", "west_auckland": "data/grannyflat_wa.log"}


def log_path(key: str) -> str:
    return _LOGS.get(key, f"data/grannyflat_{key}.log")


def done_marker(key: str) -> str:
    cfg = load(area=key)
    return os.path.join(cfg["storage"]["dir"], f"{area_slug(cfg)}.done")


def git(*args) -> subprocess.CompletedProcess:
    for _ in range(6):
        r = subprocess.run(["git", *args], capture_output=True, text=True)
        if r.returncode == 0 or "index.lock" not in r.stderr:
            return r
        time.sleep(5)
    return r


def publish(paths: list[str], msg: str) -> bool:
    git("add", *paths)
    r = git("commit", "--only", *paths, "-m", msg)
    if r.returncode != 0 and "nothing" not in (r.stdout + r.stderr):
        log(f"  git commit failed: {r.stderr.strip()[:200]}")
        return False
    branch = git("rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
    for i in range(4):
        if git("push", "-q", "origin", branch).returncode == 0:
            return True
        time.sleep(2 ** (i + 1))
    log("  git push failed after 4 tries")
    return False


def run_area(key: str, workers: int) -> bool:
    cfg = load(area=key)
    slug = area_slug(cfg)
    lp = log_path(key)
    sdir = cfg["storage"]["dir"]
    for stage in STAGES:
        mark = os.path.join(sdir, f"{slug}.stage_{stage}")
        if stage in ("ingest", "classify", "rents", "rules") and os.path.exists(mark):
            continue                       # finished in an earlier batch run (place resumes from its checkpoint)
        args = [sys.executable, "-m", "gsf.grannyflat.run", stage, "--area", key]
        if stage == "place":
            args += ["--workers", str(workers)]
        for attempt in range(1, 4):
            with open(lp, "a") as fh:
                rc = subprocess.run(args, stdout=fh, stderr=subprocess.STDOUT).returncode
            if rc == 0:
                with open(mark, "w") as fh:
                    fh.write(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
                break
            with open(lp, "a") as fh:
                fh.write(f"{time.strftime('%H:%M:%S', time.gmtime())} batch: {stage} failed (exit {rc}), "
                         f"attempt {attempt}/3\n")
            time.sleep(60 * attempt)
        else:
            return False
    leads = os.path.join("output", f"{slug}_leads.csv")
    co = "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
    sess = "Claude-Session: https://claude.ai/code/session_015dt5Qd9YTox4yXr2qsjBHU"
    publish([leads], f"{cfg['area']['name']} leads exported\n\n{co}\n{sess}")
    with open(done_marker(key), "w") as fh:
        fh.write(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
    return True


def main(argv=None) -> int:
    keys = (argv if argv is not None else sys.argv[1:]) or AREAS
    workers = int(os.environ.get("GF_WORKERS", "3"))
    for key in keys:
        if os.path.exists(done_marker(key)):
            continue
        log(f"batch: {key}")
        if not run_area(key, workers):
            log(f"batch: {key} failed three times at one stage; stopping (the watchdog restarts the batch)")
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
