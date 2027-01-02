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
        crawling = any(DATA.glob(".crawling-*"))
        out.append(
            "- **Refresh running:** no"
            + (" (crawl running; a refresh starts 20 min after the last one)" if crawling else "")
        )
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
    out.append(f"- **Export memory:** {export_memory(DATA / '.export-mem.json')}")
    if restarts := service_restarts():
        out.append(f"- **Pipeline service:** {restarts}")
    return out


STALE_EXPORT_H = 24


def export_alert(exports: list[Path]) -> list[str]:
    """A loud line when no export has landed for STALE_EXPORT_H hours (2026-12-30: 3 days of
    OOM-killed exports went unnoticed)."""
    if not exports:
        return ["> **ALERT: no export yet.**", ""]
    made = json.loads((exports[-1] / "manifest.json").read_text()).get("created_at")
    try:
        age_h = (datetime.now(UTC) - datetime.fromisoformat(str(made))).total_seconds() / 3600
    except ValueError:
        return []
    if age_h <= STALE_EXPORT_H:
        return []
    return [
        f"> **ALERT: the last export is {age_h:.0f} h old** (over {STALE_EXPORT_H} h)."
        " See Export memory and Pipeline service below.",
        "",
    ]


def export_memory(f: Path) -> str:
    """Peak memory of the newest export run (data/.export-mem.json, written by `leads export run`
    every 30 s). A run still marked running whose process is gone was killed."""
    if not f.exists():
        return "not recorded yet"
    try:
        m = json.loads(f.read_text())
    except ValueError:
        return "unreadable"
    gb = f"peak {m['peak_rss_kb'] / 2**20:.1f} GB RAM + {m['peak_swap_kb'] / 2**20:.1f} GB swap"
    when = _hm(str(int(m["updated"])))
    state = m["state"]
    if state == "running" and not Path(f"/proc/{m['pid']}").exists():
        return f"**last {m['label']} export was KILLED** (likely out of memory), {gb}, at {when}"
    if state == "running":
        return f"{m['label']} export running, {gb} so far ({when})"
    return f"{gb} (last {m['label']} export, {state} {when}; VM has 16 GB RAM + 8 GB swap)"


def service_restarts() -> str:
    """Automatic restarts of the pipeline (an OOM kill stops the whole unit; systemd restarts)."""
    out = subprocess.run(
        ["/usr/bin/systemctl", "show", "alphacall-pipeline", "-p", "NRestarts", "-p", "Result"],
        capture_output=True, text=True, check=False,
    ).stdout  # fmt: skip
    kv = dict(line.split("=", 1) for line in out.splitlines() if "=" in line)
    n = int(kv.get("NRestarts") or 0)
    if not n:
        return ""
    res = kv.get("Result")
    return f"restarted automatically {n} times since the last boot (last result: {res})"


# Band 1 sub-bands. A 1-strong lead counts once, under its strongest signal by scoring weight
# (the rule the opener uses): leave-a-message 10, hiring receptionist 8 (careers page or job
# board), phone-only booking 6.
STRONG_SPLIT = (
    ("1-strong: leave-a-message", ("leave_message_text",)),
    ("1-strong: hiring receptionist", ("hiring_receptionist", "hiring_job_post")),
    ("1-strong: phone-only booking", ("phone_only_booking",)),
)


def email_counts(ex: Path) -> list[str]:
    """Leads with an email (emails.json, written with emails.csv.gz after each export)."""
    f = ex / "emails.json"
    if not f.exists():
        head = f"## Leads with an email (export `{ex.name}`)"
        return [head, "", "Email file not written yet.", ""]
    c: dict[str, int] = json.loads(f.read_text())["counts"]
    got = {tuple(k.split(":", 2)[1:]): v for k, v in c.items() if k.startswith("email:")}
    countries = sorted({k[0] for k in got})
    subs = ["1-hiring-fresh", *(label for label, _ in STRONG_SPLIT), "1-strong: other", "1-hours"]
    rows = [("Band 1", "band1"), *((f"- {sb}", sb) for sb in subs if sb != "1-strong: other"
            or any(k[1] == sb for k in got)), ("Band 2", "band2"), ("Band 3", "band3")]  # fmt: skip
    lines = [
        f"## Leads with an email (export `{ex.name}`)",
        "",
        "Gate-passing leads whose own site publishes an email, suppressed emails removed"
        f" ({c.get('suppressed', 0):,} removed). File: `emails.csv.gz` in the export folder"
        " (VM only).",
        "",
        "| Band | " + " | ".join(countries) + " | All |",
        "|---|" + "---:|" * (len(countries) + 1),
    ]
    for label, key in rows:
        vals = [got.get((cc, key), 0) for cc in countries]
        lines.append(f"| {label} | " + " | ".join(f"{v:,}" for v in vals) + f" | {sum(vals):,} |")
    return [*lines, ""]


def band1_subbands(ex: Path, con: duckdb.DuckDBPyConnection) -> list[str]:
    f = ex / "leads.parquet"
    if not f.exists():
        return []
    case = " ".join(
        f"when list_has_any(signals, {list(sig)}) then '{label}'" for label, sig in STRONG_SPLIT
    )
    q = (
        "select country, case when dial_band = '1-strong' then case "  # noqa: S608
        + case
        + " else '1-strong: other' end else dial_band end as sub, count(*)"
        " from read_parquet(?) where compliance_status = 'pass' group by all"
    )
    got = {(c, sb): n for c, sb, n in con.execute(q, [str(f)]).fetchall()}
    subs = ["1-hiring-fresh", *(label for label, _ in STRONG_SPLIT), "1-strong: other", "1-hours"]
    subs = [sb for sb in subs if sb != "1-strong: other" or any(k[1] == sb for k in got)]
    countries = sorted({c for c, _ in got})
    lines = [
        f"## Band 1 by sub-band (export `{ex.name}`)",
        "",
        "A 1-strong lead counts once, under its strongest signal: leave-a-message, then hiring"
        " receptionist, then phone-only booking.",
        "",
        "| Sub-band | " + " | ".join(countries) + " | All |",
        "|---|" + "---:|" * (len(countries) + 1),
    ]
    for sb in subs:
        vals = [got.get((c, sb), 0) for c in countries]
        lines.append(f"| {sb} | " + " | ".join(f"{v:,}" for v in vals) + f" | {sum(vals):,} |")
    tot = [sum(n for (c2, _), n in got.items() if c2 == c) for c in countries]
    lines += [
        "| **Band 1** | " + " | ".join(f"**{v:,}**" for v in tot) + f" | **{sum(tot):,}** |",
        "",
    ]
    return lines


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
        *export_alert(exports),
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
        lines += band1_subbands(ex, con)
        lines += email_counts(ex)
    else:
        lines += ["No export yet.", ""]
    (ROOT / "docs" / "status.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()
