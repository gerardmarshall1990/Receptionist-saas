"""Write docs/status.md: progress readable on GitHub without a session.

Counts only, no contact data.

uv run python deploy/gcp/status.py      (deploy/gcp/status.sh commits and pushes it hourly)
"""

from __future__ import annotations

import json
import os
import re
import shutil
from datetime import UTC, datetime
from pathlib import Path

import duckdb
import psycopg

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
PHASES = [
    ".phase-1-us-load", ".phase-2-us-crawl", ".phase-3-ca-fix", ".phase-4-tier2-load",
    ".phase-5-tier2-crawl", ".phase-6-au-load", ".phase-7-au-crawl",
    ".max-us-w1-load", ".max-us-w1-crawl", ".max-us-w2-load", ".max-us-w2-crawl",
    ".max-us-w3-load", ".max-us-w3-crawl", ".max-ca-load", ".max-ca-crawl",
    ".max-au-load", ".max-au-crawl",
]  # fmt: skip
REDACT = [
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"), "<email>"),
    (re.compile(r"\+?\d[\d\s().-]{6,}\d"), "<number>"),
]


def rows(sql: str) -> list[tuple[str, int]]:
    with psycopg.connect(os.environ["LEADS_DATABASE_URL"], connect_timeout=30) as conn:
        return [(str(a), int(b)) for a, b in conn.execute(sql).fetchall()]


def last_error(log: Path) -> str:
    if not log.exists():
        return "none"
    with log.open("rb") as fh:
        fh.seek(max(0, log.stat().st_size - 5_000_000))
        lines = fh.read().decode("utf-8", "replace").splitlines()
    for ln in reversed(lines):
        if '"level": "error"' not in ln:
            continue
        try:
            rec = json.loads(ln)
        except ValueError:
            continue
        msg = str(rec.get("error") or rec.get("event"))[:200]
        for pat, rep in REDACT:
            msg = pat.sub(rep, msg)
        return f"{rec.get('timestamp', '?')} `{rec.get('event', '?')}`: {msg}"
    return "none"


def main() -> None:
    now = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    done = [p for p in PHASES if (DATA / p).exists()]
    current = next((p for p in PHASES if p not in done), "all done")
    stop = (DATA / ".max-DISK-STOP").exists()
    sites = dict(rows("select status, count(*) from crawl_sites group by 1"))
    biz = rows("select country, count(*) from businesses group by 1 order by 2 desc")
    exports = sorted(d for d in (DATA / "exports").glob("*") if (d / "leads.parquet").exists())
    lines = [
        "# Leads engine status (GCP VM `alphacall-leads`)",
        "",
        f"Updated {now}, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.",
        "",
        f"- **Phase now:** `{current.lstrip('.')}`"
        + (" (**DISK STOP: waiting for the owner**)" if stop else ""),
        f"- **Phases done:** {', '.join(p.lstrip('.') for p in done) or 'none'}",
        f"- **Sites left to crawl (pending):** {sites.get('pending', 0):,}",
        "- **Crawl queue:** " + ", ".join(f"{k} {v:,}" for k, v in sorted(sites.items())),
        "- **Businesses loaded:** " + ", ".join(f"{c} {n:,}" for c, n in biz),
        f"- **Disk free:** {shutil.disk_usage(DATA).free / 2**30:.0f} GB",
        f"- **Last error:** {last_error(DATA / 'run.log')}",
        "",
    ]
    if exports:
        ex = exports[-1]
        con = duckdb.connect()
        counts: dict[tuple[str, str], int] = {}
        files = {
            "1": "leads.parquet",
            "2": "band2_weak_signals.parquet",
            "3": "band3_no_signal.parquet",
        }
        for band, name in files.items():
            f = ex / name
            if not f.exists():
                continue
            q = (
                "select country, count(*) from read_parquet(?) "
                "where ? or compliance_status = 'pass' group by 1"
            )
            for country, n in con.execute(q, [str(f), band != "1"]).fetchall():
                counts[(country, band)] = n
        countries = sorted({c for c, _ in counts})
        lines += [
            f"## Totals by country and band (export `{ex.name}`)",
            "",
            "| Country | Band 1 | Band 2 | Band 3 |",
            "|---|---:|---:|---:|",
        ]
        for c in countries:
            cells = " | ".join(f"{counts.get((c, b), 0):,}" for b in "123")
            lines.append(f"| {c} | {cells} |")
        tot = [sum(n for (_, b), n in counts.items() if b == band) for band in "123"]
        lines += ["| **All** | " + " | ".join(f"**{n:,}**" for n in tot) + " |", ""]
    else:
        lines += ["No export yet.", ""]
    (ROOT / "docs" / "status.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()
