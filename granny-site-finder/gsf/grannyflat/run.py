"""Granny-flat scanner CLI.

  LINZ_API_KEY=... python -m gsf.grannyflat.run ingest      # M1
  python -m gsf.grannyflat.run rules                        # M2 (prints pass/fail/review by reason)
  python -m gsf.grannyflat.run place                        # M3 placement solver + metrics
  python -m gsf.grannyflat.run handcheck                    # sample 50 passes + 20 fails with GeoMaps links
"""
from __future__ import annotations

import argparse
import sys

from ..config import load_env
from .config import load


def main(argv=None) -> int:
    load_env()
    ap = argparse.ArgumentParser(prog="gsf.grannyflat")
    ap.add_argument("stage", choices=["ingest", "rules", "place", "handcheck", "all"])
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args(argv)
    cfg = load()
    if a.stage in ("ingest", "all"):
        from .ingest import Ingest
        print(Ingest(cfg).run(a.workers))
    if a.stage in ("rules", "all"):
        from .pipeline import run_rules
        run_rules(cfg)
    if a.stage in ("place", "all"):
        from .pipeline import run_place
        run_place(cfg, workers=a.workers, limit=a.limit)
    if a.stage in ("handcheck", "all"):
        from .pipeline import handcheck
        handcheck(cfg)
    return 0


if __name__ == "__main__":
    sys.exit(main())
