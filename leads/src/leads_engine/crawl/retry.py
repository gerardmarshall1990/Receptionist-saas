"""Error retry pass (owner, 2026-12-28): after the US waves, crawl errored sites again, slower and
with a longer timeout, at most MAX_RETRIES extra times per site.

Only transient failures are retried: connect / timeout / read / protocol errors and 5xx answers.
Never retried: robots.txt 401/403/429 and every block (spec section 7), 404/410, "not HTML",
redirect loops and bad URLs. A host that does not exist in DNS (NXDOMAIN) is retired for good
without a request. Pass 1 also notes which businesses on the queued sites are already Band 1, so
the report counts only Band 1 leads the retry added.
"""

from __future__ import annotations

import concurrent.futures as cf
import json
import socket
import urllib.parse
from collections import Counter
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import psycopg
import pyarrow.parquet as pq

from leads_engine.crawl.fetcher import LOCAL_ERROR

MAX_RETRIES = 2
DNS_DEAD = "dns: no such domain"
_TRANSIENT = (
    "ConnectError", "ConnectTimeout", "ReadTimeout", "ReadError", "WriteError", "WriteTimeout",
    "RemoteProtocolError", "NetworkError",
)  # fmt: skip
CANDIDATES = (
    "select c.domain, c.start_url, c.detail from crawl_sites c where c.status = 'error'"
    " and c.error_retries = %(prev)s and"
    r" (regexp_replace(c.detail, '^robots\.txt unreachable: ', '') = any(%(transient)s)"
    r" or c.detail = %(local)s or c.detail ~ '^(HTTP|robots\.txt) 5[0-9][0-9]$')"
)
_DEAD_ERRNOS = {socket.EAI_NONAME, getattr(socket, "EAI_NODATA", -5)}

Resolver = Callable[[str], None]  # raises socket.gaierror when the host doesn't resolve


def _resolve(host: str) -> None:
    socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)


def host_of(start_url: str) -> str:
    url = start_url if "://" in start_url else "http://" + start_url
    return (urllib.parse.urlsplit(url).hostname or "").lower()


def dead_hosts(hosts: Iterable[str], resolver: Resolver = _resolve, threads: int = 32) -> set[str]:
    """Hosts DNS says do not exist. A temporary failure (EAI_AGAIN) is not dead: it gets retried."""

    def dead(host: str) -> bool:
        if not host:
            return True
        try:
            resolver(host)
        except socket.gaierror as exc:
            return exc.errno in _DEAD_ERRNOS
        except (UnicodeError, ValueError):  # not a valid host name
            return True
        return False

    hosts = list(dict.fromkeys(hosts))
    with cf.ThreadPoolExecutor(threads) as ex:
        return {h for h, d in zip(hosts, ex.map(dead, hosts), strict=True) if d}


def newest_export(data_dir: Path) -> Path | None:
    root = data_dir / "exports"
    dirs = sorted(
        d for d in root.glob("*") if not d.name.startswith(".") and (d / "leads.parquet").exists()
    ) if root.exists() else []  # fmt: skip
    return dirs[-1] if dirs else None


def band1_ids(export: Path | None) -> dict[str, str]:
    """business_id -> country for the Band 1 rows of an export (leads.parquet, gate pass)."""
    if export is None:
        return {}
    t = pq.read_table(
        export / "leads.parquet", columns=["business_id", "country", "compliance_status"]
    ).to_pylist()
    return {r["business_id"]: r["country"] for r in t if r["compliance_status"] == "pass"}


def _state_dir(data_dir: Path) -> Path:
    d = data_dir / "error-retry"
    d.mkdir(parents=True, exist_ok=True)
    return d


def queue_pass(
    url: str,
    data_dir: Path,
    pass_no: int,
    max_attempts: int,
    resolver: Resolver = _resolve,
    threads: int = 32,
) -> dict[str, Any]:
    """Queue pass `pass_no` (1..MAX_RETRIES): errored sites with a transient failure that have
    been in pass_no - 1 passes go back to `pending` with one attempt left (a failure is final for
    this pass); hosts that don't exist are retired. Returns counts."""
    if not 1 <= pass_no <= MAX_RETRIES:
        raise ValueError(f"pass must be 1..{MAX_RETRIES}")
    started = datetime.now(UTC).isoformat()
    params = {"transient": list(_TRANSIENT), "local": LOCAL_ERROR, "prev": pass_no - 1}
    with psycopg.connect(url) as conn:
        rows = conn.execute(CANDIDATES, params).fetchall()
        by_detail = Counter(str(r[2]) for r in rows)
        dead = dead_hosts((host_of(r[1]) for r in rows), resolver, threads)
        dead_domains = [r[0] for r in rows if host_of(r[1]) in dead]
        live = [r[0] for r in rows if host_of(r[1]) not in dead]
        conn.execute(
            "update crawl_sites set detail = %s, error_retries = %s,"
            " attempts = greatest(attempts, %s), updated_at = now() where domain = any(%s)",
            (DNS_DEAD, MAX_RETRIES, max_attempts, dead_domains),
        )
        conn.execute(
            "update crawl_sites set status = 'pending', attempts = %s, error_retries = %s,"
            " next_attempt_at = now(), locked_by = null, updated_at = now() where domain = any(%s)",
            (max_attempts - 1, pass_no, live),
        )
        before: list[str] = []
        export = newest_export(data_dir)
        if pass_no == 1 and live:
            ids = conn.execute(
                "select b.id::text from businesses b where b.domain = any(%s)", (live,)
            ).fetchall()
            band1 = band1_ids(export)
            before = sorted(str(r[0]) for r in ids if str(r[0]) in band1)
        conn.commit()
    counts = {
        "pass": pass_no, "started": started, "candidates": len(rows), "dns_dead": len(dead_domains),
        "queued": len(live), "by_detail": dict(by_detail.most_common()),
    }  # fmt: skip
    state = _state_dir(data_dir)
    (state / f"pass{pass_no}.json").write_text(json.dumps(counts, indent=1))
    if pass_no == 1:
        # Business ids only (no contact data): which queued businesses were Band 1 already.
        (state / "before.json").write_text(json.dumps(
            {"export": export.name if export else None, "band1": before}
        ))  # fmt: skip
    return counts


def report(url: str, data_dir: Path) -> tuple[dict[str, Any], str]:
    """Outcome of the retried sites and the Band 1 leads they added, from the newest export.
    Returns (counts, markdown). `final` is false while that export predates the last pass."""
    state = _state_dir(data_dir)
    passes = [
        json.loads((state / f"pass{n}.json").read_text())
        for n in range(1, MAX_RETRIES + 1)
        if (state / f"pass{n}.json").exists()
    ]
    before_file = state / "before.json"
    before = set(json.loads(before_file.read_text())["band1"]) if before_file.exists() else set()
    with psycopg.connect(url) as conn:
        outcome: dict[str, int] = dict(
            conn.execute(
                "select status, count(*) from crawl_sites where error_retries > 0"
                " and detail is distinct from %s group by 1 order by 2 desc",
                (DNS_DEAD,),
            ).fetchall()
        )
        dns_dead = conn.execute(
            "select count(*) from crawl_sites where detail = %s", (DNS_DEAD,)
        ).fetchone()[0]  # type: ignore[index]
        recovered = {
            str(r[0])
            for r in conn.execute(
                "select b.id from businesses b join crawl_sites c on c.domain = b.domain"
                " where c.error_retries > 0 and c.status = 'done'"
            )
        }
    export = newest_export(data_dir)
    made = ""
    if export is not None:
        made = json.loads((export / "manifest.json").read_text()).get("created_at", "")
    last_end = state / "done"
    finished = last_end.read_text().strip() if last_end.exists() else ""
    final = bool(finished and made) and datetime.fromisoformat(made) > datetime.fromisoformat(
        finished
    )
    band1 = band1_ids(export)
    new = {b: c for b, c in band1.items() if b in recovered and b not in before}
    by_country = Counter(new.values())
    counts: dict[str, Any] = {
        "final": final, "export": export.name if export else None, "passes": passes,
        "dns_dead": dns_dead, "outcome": outcome, "sites_recovered": outcome.get("done", 0),
        "businesses_recovered": len(recovered), "new_band1": len(new),
        "new_band1_by_country": dict(sorted(by_country.items())), "retry_finished": finished,
    }  # fmt: skip
    lines = [
        "# Crawl error retry pass",
        "",
        "Owner request (2026-12-28): after the US waves, re-crawl sites that failed with a"
        " transient error (connect/timeout/read/protocol, 5xx), slower (4 s per-site delay,"
        " 40 s timeout, 48 sites at once), at most 2 extra tries per site. Robots blocks,"
        " WAF blocks, 404/410 and robots.txt 429 are never retried. Counts only.",
        "",
        "- **Status:** "
        + ("final" if final else "provisional: waiting for the full export after the retry")
        + f" (export `{counts['export']}`)",
    ]
    for p in passes:
        lines.append(
            f"- **Pass {p['pass']}** ({p['started'][:16].replace('T', ' ')} UTC):"
            f" {p['candidates']:,} errored sites eligible, {p['dns_dead']:,} retired"
            f" (domain does not exist), {p['queued']:,} re-crawled"
        )
    lines += [
        f"- **Domains that no longer exist (retired):** {dns_dead:,}",
        "- **Re-crawled sites, outcome:** "
        + (", ".join(f"{k} {v:,}" for k, v in outcome.items()) or "none yet"),
        f"- **Sites recovered (crawled OK):** {counts['sites_recovered']:,}"
        f" ({len(recovered):,} businesses)",
        f"- **New Band 1 leads from recovered sites:** {len(new):,}"
        + (
            " (" + ", ".join(f"{c} {n:,}" for c, n in sorted(by_country.items())) + ")"
            if by_country
            else ""
        ),
        "",
    ]
    return counts, "\n".join(lines)
