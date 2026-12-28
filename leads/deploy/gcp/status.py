"""Write docs/status.md: progress readable on GitHub without a session.

Counts only, no contact data.

uv run python deploy/gcp/status.py      (deploy/gcp/status.sh commits and pushes it hourly)
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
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


def _hm(epoch: str) -> str:
    return datetime.fromtimestamp(int(epoch), UTC).strftime("%Y-%m-%d %H:%M UTC")


def _dur(seconds: int) -> str:
    h, m = divmod(seconds // 60, 60)
    return f"{h} h {m:02d} min" if h else f"{m} min"


REFRESH_STEPS = (
    "crawl extract",
    "crawl prune-pages",
    "score run",
    "compliance check",
    "export run",
)


def _refresh_process() -> tuple[str, int] | None:
    """A refresh step seen in the process list (a refresh started before step files existed)."""
    out = subprocess.run(
        ["/usr/bin/ps", "-eo", "etimes=,args="], capture_output=True, text=True, check=False
    ).stdout
    for line in out.splitlines():
        secs, _, args = line.strip().partition(" ")
        for step in REFRESH_STEPS:
            if f"leads {step}" in args and "uv run" not in args:
                return step, int(datetime.now(UTC).timestamp()) - int(secs)
    return None


def refresh_lines(exports: list[Path]) -> list[str]:
    """Refresh state from scripts/pipeline.sh (data/.refresh-step, data/.refresh-last)."""
    now = int(datetime.now(UTC).timestamp())
    out = []
    cur = DATA / ".refresh-step"
    if cur.exists() and (parts := cur.read_text().strip().split("|")) and len(parts) == 4:
        step, step_at, started, mode = parts
        out.append(
            f"- **Refresh running:** yes ({mode}), step `{step}` since {_hm(step_at)}"
            f" ({_dur(now - int(step_at))}); refresh started {_hm(started)}"
            f" ({_dur(now - int(started))} ago)"
        )
    elif proc := _refresh_process():
        pstep, pstart = proc
        out.append(
            f"- **Refresh running:** yes, step `{pstep}` since {_hm(str(pstart))}"
            f" ({_dur(now - pstart)})"
        )
    else:
        out.append("- **Refresh running:** no (crawling; next refresh within 20 min)")
    last = DATA / ".refresh-last"
    if last.exists() and len(parts := last.read_text().strip().split("|")) == 4:
        started, finished, mode, times = parts
        steps = ", ".join(
            f"{k} {_dur(int(v))}" for k, v in (t.split("=") for t in times.split() if "=" in t)
        )
        out.append(
            f"- **Last refresh:** {mode}, took {_dur(int(finished) - int(started))},"
            f" finished {_hm(finished)} ({steps})"
        )
    else:
        out.append("- **Last refresh:** none recorded yet")
    if exports:
        made = json.loads((exports[-1] / "manifest.json").read_text()).get("created_at", "?")
        mode = json.loads((exports[-1] / "manifest.json").read_text()).get("mode", "full")
        out.append(f"- **Last export:** {str(made)[:16].replace('T', ' ')} UTC ({mode})")
    return out


def boot_check(log: Path) -> str:
    """The newest boot check: boot time, then its verdict (PASS/FAIL), or pending."""
    if not log.exists():
        return "none yet"
    boot, verdict = "?", "pending (runs 5 min after boot)"
    for line in log.read_text(errors="replace").splitlines():
        if line.startswith("== boot "):
            boot = line.removeprefix("== boot ").split(",")[0]
            verdict = "pending (runs 5 min after boot)"
        elif line.startswith("VERDICT: "):
            verdict = line.removeprefix("VERDICT: ")
    return f"{verdict} (boot {boot} UTC)"


def error_retry(d: Path) -> list[str]:
    """The crawl error retry pass (end of US wave 3), once it has started."""
    if not d.exists():
        return []
    rep = d / "report.json"
    if rep.exists():
        r = json.loads(rep.read_text())
        return [
            f"- **Error retry pass:** {r['sites_recovered']:,} sites recovered,"
            f" {r['new_band1']:,} new Band 1 leads ({'final' if r['final'] else 'provisional'};"
            " docs/reports/error-retry.md)"
        ]
    parts = []
    for n in (1, 2):
        f = d / f"pass{n}.json"
        if f.exists():
            p = json.loads(f.read_text())
            state = "done" if (d / f"pass{n}.done").exists() else "running"
            parts.append(f"pass {n} {state} ({p['queued']:,} sites re-crawled)")
    return [f"- **Error retry pass:** {', '.join(parts) or 'starting'}"]


def main() -> None:
    now = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    done = [p for p in PHASES if (DATA / p).exists()]
    current = next((p for p in PHASES if p not in done), "all done")
    stop = (DATA / ".max-DISK-STOP").exists()
    sites = dict(rows("select status, count(*) from crawl_sites group by 1"))
    biz = rows("select country, count(*) from businesses group by 1 order by 2 desc")
    exports = sorted(
        d
        for d in (DATA / "exports").glob("*")
        if not d.name.startswith(".") and (d / "leads.parquet").exists()
    )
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
        *refresh_lines(exports),
        f"- **Last boot check:** {boot_check(DATA / 'boot-check.log')}",
        *error_retry(DATA / "error-retry"),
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
        missing = {band for band, name in files.items() if not (ex / name).exists()}
        for band, name in files.items():
            f = ex / name
            if band in missing:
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
            cells = " | ".join(
                "file missing" if b in missing else f"{counts.get((c, b), 0):,}" for b in "123"
            )
            lines.append(f"| {c} | {cells} |")
        tot = [sum(n for (_, b), n in counts.items() if b == band) for band in "123"]
        lines += [
            "| **All** | "
            + " | ".join(
                "file missing" if b in missing else f"**{n:,}**"
                for b, n in zip("123", tot, strict=True)
            )
            + " |",
            "",
        ]
    else:
        lines += ["No export yet.", ""]
    (ROOT / "docs" / "status.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()
