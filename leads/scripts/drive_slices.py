"""Cut an export into CSV slices by country / band / niche for the "AlphaCall Leads" Drive folder.

    uv run python scripts/drive_slices.py [export_dir] [out_dir]

Writes <out_dir>/<country>/band-<n>/<niche>.csv (contract columns; JSON columns as JSON text),
and <out_dir>_zip/ for upload (zips under the connector's ~7 MB cap).
Dialling order inside each file: walk-in last, then niche value, then score. Also writes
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
        (
            d
            for d in (ROOT / "data" / "exports").iterdir()
            if not d.name.startswith(".") and (d / "leads.parquet").exists()
        ),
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
    zips = pack(out, out.with_name(out.name + "_zip"))
    print(f"{len(zips)} zips -> {out.with_name(out.name + '_zip')}")


def pack(src: Path, out: Path, limit: int = 6_500_000) -> list[Path]:
    """Pack each <country>/band-<n>/ folder of niche CSVs into zips under `limit` bytes (the Drive
    connector's upload cap is ~7 MB). A niche too big for one zip is split into row parts, each
    with the header. Each folder gets contents.csv: zip, file, niche, rows."""
    import zipfile
    import zlib

    if out.exists():
        shutil.rmtree(out)
    made: list[Path] = []
    for folder in sorted(p for p in src.glob("*/band-*") if p.is_dir()):
        pieces: list[tuple[str, str, bytes, int]] = []  # (file name, niche, csv bytes, rows)
        for f in sorted(folder.glob("*.csv")):
            lines = f.read_bytes().splitlines(keepends=True)
            head, body = lines[0], lines[1:]
            whole = head + b"".join(body)
            ratio = len(zlib.compress(whole, 6)) / max(len(whole), 1)
            per = max(1, int(len(body) * (limit * 0.9) / max(len(whole) * ratio, 1)))
            chunks = [body[i : i + per] for i in range(0, len(body), per)] or [[]]
            for i, ch in enumerate(chunks):
                name = f.name if len(chunks) == 1 else f"{f.stem}-part{i + 1}of{len(chunks)}.csv"
                pieces.append((name, f.stem, head + b"".join(ch), len(ch)))
        dest = out / folder.relative_to(src)
        dest.mkdir(parents=True, exist_ok=True)
        index = ["zip,file,niche,rows"]
        n, cur, size = 0, [], 0

        def flush(dest: Path = dest, index: list[str] = index) -> None:
            nonlocal n, cur, size
            if not cur:
                return
            n += 1
            z = dest / f"part-{n:02d}.zip"
            with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                for name, niche, data, rows in cur:
                    zf.writestr(name, data)
                    index.append(f"{z.name},{name},{niche},{rows}")
            made.append(z)
            cur, size = [], 0

        for p in pieces:
            est = len(zlib.compress(p[2], 6))
            if size + est > limit:
                flush()
            cur.append(p)
            size += est
        flush()
        (dest / "contents.csv").write_text("\n".join(index) + "\n", encoding="utf-8")
    return made


if __name__ == "__main__":
    main()
