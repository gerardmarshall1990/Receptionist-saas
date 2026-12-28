"""Crawl queue (Postgres) + runner.

Durability rule: a site's row only becomes terminal (done/blocked/...) in the same
step that its pages are written to Parquet and Postgres. If the process dies, the
site stays 'running' and is re-claimed once its lock is older than LOCK_STALE.
"""

from __future__ import annotations

import asyncio
import gzip
import os
import socket
import time
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import psycopg
import pyarrow as pa
import pyarrow.parquet as pq

from leads_engine.config_loader import CategoryConfig, CrawlConfig
from leads_engine.crawl.compact import compact_html
from leads_engine.crawl.fetcher import (
    LOCAL_ERROR,
    Fetched,
    SiteResult,
    crawl_site,
    decode,
    make_client,
)
from leads_engine.log import get_logger

LOCK_STALE = "15 minutes"
LOCAL_ERROR_BREAKER = 20  # this many local failures in a row = our side is broken: stop
FLUSH_SITES = 50
PAGE_SCHEMA = pa.schema(
    [
        ("domain", pa.string()),
        ("url", pa.string()),
        ("final_url", pa.string()),
        ("kind", pa.string()),
        ("http_status", pa.int32()),
        ("content_type", pa.string()),
        ("bytes", pa.int32()),
        ("truncated", pa.bool_()),
        ("content_hash", pa.string()),
        ("fetched_at", pa.timestamp("us", tz="UTC")),
        ("requested_at", pa.timestamp("us", tz="UTC")),
        ("html_gz", pa.binary()),
        # True: html_gz holds compact_html() output as UTF-8 (content_type says so).
        ("compacted", pa.bool_()),
    ]
)

log = get_logger("crawl")


WAVE_STEP = 10.0  # x100 in the priority: any earlier-wave site beats every later-wave site


def crawl_weights(categories: Mapping[str, CategoryConfig]) -> dict[str, float]:
    """Per-category weight for `enqueue`: value_weight plus a bonus per earlier crawl wave
    (owner, 2026-12-21: health, trades, legal, property, auto, insurance, accounting first;
    beauty, restaurants, events, fitness last). Within a wave, value orders the sites."""
    return {slug: c.value_weight + WAVE_STEP * (3 - c.crawl_wave) for slug, c in categories.items()}


def enqueue(
    url: str,
    scope: Literal["pilot", "all"] = "pilot",
    value_weights: dict[str, float] | None = None,
) -> int:
    """Queue one row per website. Priority = best business on the domain: category value,
    a usable unshared phone, independent (few locations, not a chain). Claims go best-first."""
    w = value_weights or {}
    with psycopg.connect(url, autocommit=True) as conn:
        cur = conn.execute(
            "insert into crawl_sites (domain, start_url, priority)"
            " select b.domain, min(b.website), max("
            "   100 * coalesce(v.weight, 0.5)"
            "   + case when b.phone is not null and not ('shared_phone' = any(b.flags))"
            "     then 20 else -100 end"  # no usable phone: can never be exported, so crawl last
            "   + case when b.location_count <= 3 then 10 else 0 end"
            "   - case when b.is_chain then 50 else 0 end)"
            " from businesses b left join unnest(%s::text[], %s::real[]) as v(category, weight)"
            "   on v.category = b.category"
            " where b.domain is not null and b.website is not null and (b.in_pilot_sample or %s)"
            " group by b.domain"
            " on conflict (domain) do update set priority = excluded.priority"
            "   where crawl_sites.status = 'pending'"
            "   and crawl_sites.priority is distinct from excluded.priority",
            (list(w), [float(x) for x in w.values()], scope == "all"),
        )
        return cur.rowcount


def claim(
    conn: psycopg.Connection[Any],
    worker: str,
    n: int,
    max_attempts: int,
    niche_batch: str | None = None,
    pending_only: bool = False,
) -> list[tuple[str, str]]:
    """Claim up to n sites, best first. Two index-friendly steps: pending sites by priority
    (crawl_sites_claim_idx), then retryable errors and stale locks. A single OR query can't use
    the index and scans the whole queue on every claim, which stalls workers at scale.
    `niche_batch`: only sites of businesses in that batch (a niche pilot never drifts into the
    rest of the queue). `pending_only`: skip the second step (the error retry pass claims exactly
    the sites it queued)."""
    scope = ""
    extra: tuple[Any, ...] = ()
    if niche_batch is not None:
        scope = " and domain in (select domain from businesses where niche_batch = %s)"
        extra = (niche_batch,)
    take = (
        "update crawl_sites set status = 'running', locked_by = %s, locked_at = now(),"
        " attempts = attempts + 1, updated_at = now()"
        " where domain in (select domain from crawl_sites where {cond}"
        "   order by priority desc, domain for update skip locked limit %s)"
        " returning domain, start_url"
    )
    rows = conn.execute(
        take.format(cond="status = 'pending'" + scope), (worker, *extra, n)
    ).fetchall()
    if len(rows) < n and not pending_only:
        rows += conn.execute(
            take.format(
                cond="((status = 'error' and attempts < %s and next_attempt_at <= now())"
                " or (status = 'running' and locked_at < now() - %s::interval))" + scope
            ),
            (worker, max_attempts, LOCK_STALE, *extra, n - len(rows)),
        ).fetchall()
    return [(r[0], r[1]) for r in rows]


def _page_row(r: SiteResult, p: Fetched, signatures: tuple[str, ...] = ()) -> dict[str, Any]:
    body, content_type, compacted = p.body, p.content_type, False
    if signatures:
        body = compact_html(decode(p.body, p.content_type), signatures).encode("utf-8")
        content_type, compacted = "text/html; charset=utf-8", True
    return {
        "domain": r.domain,
        "url": p.url,
        "final_url": p.final_url,
        "kind": p.kind,
        "http_status": p.status,
        "content_type": content_type,
        "bytes": len(p.body),
        "truncated": p.truncated,
        "content_hash": p.content_hash,
        "fetched_at": p.fetched_at,
        "requested_at": p.requested_at,
        "html_gz": gzip.compress(body),
        "compacted": compacted,
    }


_INSERT_PAGE = (
    "insert into pages (domain, url, final_url, kind, http_status, content_type,"
    " bytes, content_hash, fetched_at, requested_at, parquet_file)"
    " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
)


@dataclass
class Buffer:
    out_dir: Path
    run_id: str
    signatures: tuple[str, ...] = ()
    results: list[SiteResult] = field(default_factory=list)
    seq: int = 0
    counts: dict[str, int] = field(default_factory=dict)

    def add(self, r: SiteResult) -> None:
        self.results.append(r)
        self.counts[r.status] = self.counts.get(r.status, 0) + 1
        self.counts["pages"] = self.counts.get("pages", 0) + len(r.pages)

    def flush(self, conn: psycopg.Connection[Any], max_attempts: int) -> None:
        if not self.results:
            return
        rows = [_page_row(r, p, self.signatures) for r in self.results for p in r.pages]
        path: Path | None = None
        if rows:
            self.out_dir.mkdir(parents=True, exist_ok=True)
            path = self.out_dir / f"{self.run_id}-{self.seq:05d}.parquet"
            tmp = path.with_suffix(".tmp")
            pq.write_table(pa.Table.from_pylist(rows, schema=PAGE_SCHEMA), tmp, compression="zstd")
            os.replace(tmp, path)
            self.seq += 1
        with conn.transaction():
            for r in self.results:
                conn.execute("delete from pages where domain = %s", (r.domain,))
                for p in r.pages:
                    conn.execute(
                        _INSERT_PAGE,
                        (r.domain, p.url, p.final_url, p.kind, p.status, p.content_type,
                         len(p.body), p.content_hash, p.fetched_at, p.requested_at,
                         str(path) if path else None),
                    )  # fmt: skip
                status = r.status
                if r.detail == LOCAL_ERROR:
                    # Our side failed: put it back as if never claimed (attempt not counted),
                    # unless the site had already failed max_attempts times (owner, 2026-12-21:
                    # skip a site that failed 3+ times; it must not loop back to the queue).
                    conn.execute(
                        "update crawl_sites set"
                        " status = case when attempts > %(m)s then 'error' else 'pending' end,"
                        " detail = case when attempts > %(m)s then %(d)s end,"
                        " attempts = case when attempts > %(m)s then attempts"
                        " else greatest(attempts - 1, 0) end,"
                        " locked_by = null, updated_at = now() where domain = %(dom)s",
                        {"m": max_attempts, "d": LOCAL_ERROR, "dom": r.domain},
                    )
                    continue
                if status == "error" and r.retryable:
                    conn.execute(
                        "update crawl_sites set status = 'error', detail = %s, locked_by = null,"
                        " next_attempt_at = now() + interval '10 minutes' * attempts,"
                        " updated_at = now(), run_id = %s where domain = %s",
                        (r.detail, self.run_id, r.domain),
                    )
                    continue
                if status == "error":
                    # Not retryable: burn the remaining attempts so it is never re-claimed.
                    conn.execute(
                        "update crawl_sites set attempts = %s where domain = %s",
                        (max_attempts, r.domain),
                    )
                conn.execute(
                    "update crawl_sites set status = %s, detail = %s, final_url = %s,"
                    " pages_fetched = %s, locked_by = null, updated_at = now(), run_id = %s"
                    " where domain = %s",
                    (status, r.detail, r.final_url, len(r.pages), self.run_id, r.domain),
                )
        self.results.clear()


async def run(
    url: str,
    cfg: CrawlConfig,
    data_dir: Path,
    *,
    max_sites: int,
    time_limit_s: float,
    run_id: str | None = None,
    signatures: tuple[str, ...] = (),
    niche_batch: str | None = None,
    pending_only: bool = False,
) -> dict[str, int]:
    """`signatures`: when given, saved pages are compacted (crawl/compact.py).
    `niche_batch`: claim only that batch's sites. `pending_only`: never re-claim errored sites."""
    run_id = run_id or str(uuid.uuid4())
    worker = f"{socket.gethostname()}:{os.getpid()}"
    buf = Buffer(data_dir / "crawl" / "pages", run_id, signatures)
    deadline = time.monotonic() + time_limit_s
    claimed = 0
    sem = asyncio.Semaphore(cfg.concurrency_sites)
    with psycopg.connect(url, autocommit=True) as conn:
        # A fresh small client per site: every site is a different host (nothing to reuse),
        # and a connection slot leaked by a failed proxy tunnel can't pile up across
        # thousands of sites (a shared client did exactly that and stalled the pilot run).
        local_errors = 0

        async def one(domain: str, start: str) -> None:
            nonlocal local_errors
            async with sem:
                try:
                    async with make_client(cfg) as client:
                        res = await crawl_site(client, cfg, domain, start)
                except Exception as exc:  # a bug in one site must not stop the run
                    res = SiteResult(
                        domain, "error", detail=f"crawler error: {type(exc).__name__}: {exc}"[:500]
                    )
                local_errors = local_errors + 1 if res.detail == LOCAL_ERROR else 0
                buf.add(res)

        tasks: set[asyncio.Task[None]] = set()
        while True:
            if local_errors >= LOCAL_ERROR_BREAKER:
                log.error("crawl_circuit_breaker", consecutive_local_errors=local_errors)
                for t in tasks:
                    t.cancel()
                break
            room = cfg.concurrency_sites * 2 - len(tasks)
            if room > 0 and claimed < max_sites and time.monotonic() < deadline:
                batch = claim(
                    conn, worker, min(room, max_sites - claimed), cfg.max_attempts, niche_batch,
                    pending_only,
                )  # fmt: skip
                claimed += len(batch)
                for domain, start in batch:
                    tasks.add(asyncio.create_task(one(domain, start)))
                if not batch and not tasks:
                    break
            elif not tasks:
                break
            _, tasks = await asyncio.wait(tasks, timeout=5, return_when=asyncio.FIRST_COMPLETED)
            if len(buf.results) >= FLUSH_SITES:
                buf.flush(conn, cfg.max_attempts)
                log.info("crawl_progress", claimed=claimed, **buf.counts)
        buf.flush(conn, cfg.max_attempts)
        if local_errors >= LOCAL_ERROR_BREAKER:
            # Unfinished claims go back to the queue untouched.
            conn.execute(
                "update crawl_sites set status = 'pending', attempts = greatest(attempts - 1, 0),"
                " locked_by = null where status = 'running' and locked_by = %s",
                (worker,),
            )
            raise RuntimeError(
                f"stopped: {local_errors} consecutive local network errors (our side, not sites)"
            )
    log.info("crawl_finished", claimed=claimed, **buf.counts)
    return {"claimed": claimed, **buf.counts}
