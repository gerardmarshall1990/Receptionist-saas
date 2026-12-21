"""Cut an export into CSV slices by country / band / niche for the "AlphaCall Leads" Drive folder.

    uv run python scripts/drive_slices.py [export_dir] [out_dir]

Writes <out_dir>/<country>/band-<n>/<niche>.csv (contract columns; JSON columns as JSON text),
dialling order inside each file: walk-in last, then niche value, then score. Also writes
<out_dir>/totals.json and prints the running totals: leads by country and band.
Band 1 = leads.parquet (pass), Band 2 = band2_weak_signals.parquet,
Band 3 = band3_no_signal.parquet.
"""

from __future__ import annotations

import csv
import json
import shutil
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from leads_engine.compliance.export import (  # noqa: E402
    BAND2_FILES,
    BAND3_FILE,
    CONTRACT_FIELDS,
    JSON_FIELDS,
)

FILES = {"1": "leads.parquet", "2": BAND2_FILES[0], "3": BAND3_FILE}


def newest_export() -> Path:
    dirs = sorted(
        (d for d in (ROOT / "data" / "exports").iterdir() if (d / "leads.parquet").exists()),
        key=lambda d: d.name,
    )
    return dirs[-1]


def rows_of(path: Path, band: str) -> Any:
    if not path.exists():
        return
    for batch in pq.ParquetFile(path).iter_batches(batch_size=50_000):
        for r in batch.to_pylist():
            if band == "1" and r["compliance_status"] != "pass":
                continue
            yield r


def main() -> None:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else newest_export()
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "data" / "drive"
    if out.exists():
        shutil.rmtree(out)
    totals: Counter[tuple[str, str]] = Counter()
    for band, name in FILES.items():
        groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        for r in rows_of(src / name, band):
            groups[(r["country"], r["category"])].append(r)
        for (country, niche), rows in groups.items():
            rows.sort(
                key=lambda r: (bool(r.get("walk_in")), -(r.get("niche_value") or 0), -r["score"])
            )
            f = out / country / f"band-{band}" / f"{niche}.csv"
            f.parent.mkdir(parents=True, exist_ok=True)
            with f.open("w", newline="", encoding="utf-8") as fh:
                w = csv.DictWriter(fh, fieldnames=list(CONTRACT_FIELDS), extrasaction="ignore")
                w.writeheader()
                for r in rows:
                    w.writerow(
                        {
                            k: json.dumps(r.get(k)) if k in JSON_FIELDS else r.get(k)
                            for k in CONTRACT_FIELDS
                        }
                    )
            totals[(country, band)] += len(rows)
    summary = {
        "export": src.name,
        "by_country_band": {f"{c} band {b}": n for (c, b), n in sorted(totals.items())},
    }
    (out / "totals.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    for (c, b), n in sorted(totals.items()):
        print(f"{c} band {b}: {n:,}")


if __name__ == "__main__":
    main()
