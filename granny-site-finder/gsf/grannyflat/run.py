"""Granny-flat scanner CLI.

  LINZ_API_KEY=... python -m gsf.grannyflat.run ingest      # M1
  python -m gsf.grannyflat.run rules                        # M2 (prints pass/fail/review by reason)
  python -m gsf.grannyflat.run place                        # M3 placement solver + metrics
  python -m gsf.grannyflat.run classify                     # building classes (addresses, geometry, vision)
  python -m gsf.grannyflat.run handcheck                    # sample 50 passes + 20 fails with GeoMaps links
  python -m gsf.grannyflat.run handcheck --passes 10 --fails 10 --include "23 Farwood"
"""
from __future__ import annotations

import argparse
import sys

from ..config import load_env
from .config import load


def main(argv=None) -> int:
    load_env()
    ap = argparse.ArgumentParser(prog="gsf.grannyflat")
    ap.add_argument("stage", choices=["ingest", "classify", "rules", "place", "rents", "handcheck", "export", "all"])
    ap.add_argument("--area", default=None, help="area key from config `areas` (default: henderson)")
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--passes", type=int, default=50, help="handcheck: random passes")
    ap.add_argument("--fails", type=int, default=20, help="handcheck: random fails")
    ap.add_argument("--vision", type=int, default=0, help="handcheck: sites whose class the vision model decided")
    ap.add_argument("--include", action="append", default=[], help="handcheck: address prefix to always include")
    ap.add_argument("--name", default=None, help="handcheck: output file name")
    ap.add_argument("--products", default=None, help="place: re-place only these products (comma list), keep the others' saved results")
    a = ap.parse_args(argv)
    cfg = load(area=a.area)
    if a.stage in ("ingest", "all"):
        from .ingest import Ingest
        print(Ingest(cfg).run(a.workers))
    if a.stage in ("classify", "all"):
        from .classify import run_classify
        run_classify(cfg)
    if a.stage in ("rules", "all"):
        from .pipeline import run_rules
        run_rules(cfg)
    if a.stage in ("place", "all"):
        from .pipeline import run_place
        run_place(cfg, workers=a.workers, limit=a.limit, products=a.products.split(",") if a.products else None)
    if a.stage in ("rents", "all"):
        from .rents import run_rents
        run_rents(cfg)
    if a.stage in ("handcheck", "all"):
        from .pipeline import handcheck
        handcheck(cfg, a.passes, a.fails, include=a.include, name=a.name, n_vision=a.vision)
    if a.stage in ("export", "all"):
        from .pipeline import export_leads
        export_leads(cfg)
    return 0


if __name__ == "__main__":
    sys.exit(main())
