"""Crawl error retry pass (2026-12-28): which errors are retried, DNS retirement, at most two extra
tries per site, pending-only claims, and the Band 1 count in the report."""

from __future__ import annotations

import json
import socket
import uuid
from pathlib import Path

import psycopg
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from leads_engine import db
from leads_engine.crawl import retry, runner
from leads_engine.crawl.fetcher import SiteResult
from tests.conftest import needs_db
from tests.test_crawl_store import _business

pytestmark = [pytest.mark.db, needs_db]

SITES = {  # domain: (detail, attempts) -- every row is status 'error'
    "connect.test": ("robots.txt unreachable: ConnectError", 1),
    "timeout.test": ("robots.txt unreachable: ReadTimeout", 1),
    "robots5xx.test": ("robots.txt 503", 1),
    "home5xx.test": ("HTTP 500", 3),
    "homeconn.test": ("ConnectTimeout", 1),
    "dead.test": ("robots.txt unreachable: ConnectError", 1),
    "robots429.test": ("robots.txt 429", 1),  # rate-limited us: respected, never retried
    "notfound.test": ("HTTP 404", 3),
    "nothtml.test": ("not HTML", 3),
    "loop.test": ("robots.txt unreachable: TooManyRedirects", 1),
    "bug.test": ("crawler error: InvalidURL: bad", 3),
}
QUEUED = {"connect.test", "timeout.test", "robots5xx.test", "home5xx.test", "homeconn.test"}


def fake_dns(host: str) -> None:
    if host.startswith("dead.") or host.startswith("www.dead."):
        raise socket.gaierror(socket.EAI_NONAME, "Name or service not known")


def _seed(url: str) -> None:
    db.migrate(url)
    with psycopg.connect(url, autocommit=True) as conn:
        for d, (detail, attempts) in SITES.items():
            conn.execute(
                "insert into crawl_sites (domain, start_url, status, detail, attempts)"
                " values (%s, %s, 'error', %s, %s)",
                (d, f"http://www.{d}/", detail, attempts),
            )
        conn.execute("insert into crawl_sites (domain, start_url) values ('blocked.test', 'x')")
        conn.execute("update crawl_sites set status = 'blocked' where domain = 'blocked.test'")


def _status(url: str) -> dict[str, tuple[str, str | None, int, int]]:
    with psycopg.connect(url) as conn:
        return {
            r[0]: (r[1], r[2], r[3], r[4])
            for r in conn.execute(
                "select domain, status, detail, attempts, error_retries from crawl_sites"
            )
        }


def test_only_transient_errors_are_queued_and_dead_hosts_retired(
    fresh_db: str, tmp_path: Path
) -> None:
    _seed(fresh_db)
    counts = retry.queue_pass(fresh_db, tmp_path, 1, max_attempts=3, resolver=fake_dns)
    assert counts["candidates"] == 6
    assert (counts["queued"], counts["dns_dead"]) == (5, 1)
    st = _status(fresh_db)
    assert {d for d, s in st.items() if s[0] == "pending"} == QUEUED
    for d in QUEUED:  # one attempt left: a failure is final for this pass
        assert st[d][2:] == (2, 1)
    assert st["dead.test"] == ("error", retry.DNS_DEAD, 3, retry.MAX_RETRIES)
    for d in ("robots429.test", "notfound.test", "nothtml.test", "loop.test", "bug.test"):
        assert st[d][0] == "error"
        assert st[d][3] == 0  # untouched
        assert st[d][1] == SITES[d][0]
    assert json.loads((tmp_path / "error-retry" / "pass1.json").read_text())["queued"] == 5


def test_at_most_two_retries_and_pass_two_takes_only_repeat_failures(
    fresh_db: str, tmp_path: Path
) -> None:
    _seed(fresh_db)
    retry.queue_pass(fresh_db, tmp_path, 1, max_attempts=3, resolver=fake_dns)
    with psycopg.connect(fresh_db, autocommit=True) as conn:
        got = {d for d, _ in runner.claim(conn, "w", 100, max_attempts=3, pending_only=True)}
        assert got == QUEUED
        buf = runner.Buffer(tmp_path / "pages", str(uuid.uuid4()))
        for d in QUEUED - {"connect.test"}:
            buf.add(SiteResult(d, "done"))
        buf.add(SiteResult("connect.test", "error", detail="ConnectError", retryable=True))
        buf.flush(conn, 3)
        conn.execute("update crawl_sites set next_attempt_at = now() - interval '1 hour'")
        # The failure used the pass's last attempt: no worker re-claims it in this pass.
        again = {d for d, _ in runner.claim(conn, "w", 100, max_attempts=3)}
        assert "connect.test" not in again

    counts = retry.queue_pass(fresh_db, tmp_path, 2, max_attempts=3, resolver=fake_dns)
    assert counts["queued"] == 1
    assert _status(fresh_db)["connect.test"][0] == "pending"
    with psycopg.connect(fresh_db, autocommit=True) as conn:
        runner.claim(conn, "w", 100, max_attempts=3, pending_only=True)
        buf = runner.Buffer(tmp_path / "pages", str(uuid.uuid4()))
        buf.add(SiteResult("connect.test", "error", detail="ConnectError", retryable=True))
        buf.flush(conn, 3)
    # Two retries spent: nothing left for any later pass.
    with pytest.raises(ValueError, match="pass must be"):
        retry.queue_pass(fresh_db, tmp_path, 3, max_attempts=3, resolver=fake_dns)
    assert _status(fresh_db)["connect.test"] == ("error", "ConnectError", 3, 2)
    with psycopg.connect(fresh_db, autocommit=True) as conn:
        conn.execute("update crawl_sites set next_attempt_at = now() - interval '1 hour'")
        assert "connect.test" not in {d for d, _ in runner.claim(conn, "w", 100, max_attempts=3)}


def test_pending_only_never_claims_errored_sites(fresh_db: str) -> None:
    _seed(fresh_db)
    with psycopg.connect(fresh_db, autocommit=True) as conn:
        conn.execute("update crawl_sites set next_attempt_at = now() - interval '1 hour'")
        assert runner.claim(conn, "w", 100, max_attempts=3, pending_only=True) == []
        assert runner.claim(conn, "w", 100, max_attempts=3) != []  # the main crawl still would


def _export(root: Path, name: str, created: str, rows: list[tuple[str, str, str]]) -> None:
    d = root / "exports" / name
    d.mkdir(parents=True)
    pq.write_table(
        pa.table({"business_id": [r[0] for r in rows], "country": [r[1] for r in rows],
                  "compliance_status": [r[2] for r in rows]}),
        d / "leads.parquet",
    )  # fmt: skip
    (d / "manifest.json").write_text(json.dumps({"created_at": created}))


def test_report_counts_only_new_band1_leads_on_recovered_sites(
    fresh_db: str, tmp_path: Path
) -> None:
    _seed(fresh_db)
    with psycopg.connect(fresh_db, autocommit=True) as conn:
        a = _business(conn, "Already", "http://www.connect.test/", "connect.test", None)
        b = _business(conn, "Newly", "http://www.timeout.test/", "timeout.test", None)
        c = _business(conn, "Still failing", "http://www.homeconn.test/", "homeconn.test", None)
        d = _business(conn, "Never queued", "http://www.notfound.test/", "notfound.test", None)
    # Before the retry, "Already" was Band 1 (e.g. from directory data).
    _export(tmp_path, "20261230-000000-aaaa", "2026-12-30T00:00:00+00:00", [(a, "US", "pass")])
    retry.queue_pass(fresh_db, tmp_path, 1, max_attempts=3, resolver=fake_dns)
    with psycopg.connect(fresh_db, autocommit=True) as conn:
        runner.claim(conn, "w", 100, max_attempts=3, pending_only=True)
        buf = runner.Buffer(tmp_path / "pages", str(uuid.uuid4()))
        for dom in ("connect.test", "timeout.test", "robots5xx.test", "home5xx.test"):
            buf.add(SiteResult(dom, "done"))
        buf.add(SiteResult("homeconn.test", "error", detail="ConnectTimeout", retryable=True))
        buf.flush(conn, 3)
    (tmp_path / "error-retry" / "done").write_text("2026-12-31T00:00:00+00:00")

    counts, md = retry.report(fresh_db, tmp_path)
    assert counts["final"] is False  # the newest export predates the retry
    _export(tmp_path, "20261231-060000-bbbb", "2026-12-31T06:00:00+00:00",
            [(a, "US", "pass"), (b, "CA", "pass"), (c, "US", "pass"), (d, "US", "pass")])  # fmt: skip
    counts, md = retry.report(fresh_db, tmp_path)
    assert counts["final"] is True
    assert counts["sites_recovered"] == 4
    assert counts["businesses_recovered"] == 2  # a and b (the other two sites have no business)
    assert counts["new_band1"] == 1  # b only: a was Band 1 before, c's site still fails
    assert counts["new_band1_by_country"] == {"CA": 1}
    assert counts["dns_dead"] == 1
    assert "New Band 1 leads from recovered sites:** 1 (CA 1)" in md
