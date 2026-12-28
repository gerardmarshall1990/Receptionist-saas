"""Incremental refresh (2026-12-24): score and export re-process only changed businesses, and an
incremental export writes the same files as a full one."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import psycopg
import pyarrow.parquet as pq
import pytest
from psycopg import sql

from leads_engine.compliance.export import (
    BAND2_FILES,
    BAND3_FILE,
    prune_exports,
    run_export,
)
from leads_engine.compliance_commands import add_suppressions
from leads_engine.scoring import run as scoring
from tests.conftest import needs_db
from tests.test_compliance import CFG, _seed

FILES = ("leads.parquet", BAND2_FILES[0], BAND3_FILE)


def _export(url: str, tmp: Path, **kw: Any) -> Any:
    return run_export(
        url, CFG, where=sql.SQL("true"), params=[], origin="cli", out_root=tmp / "exports", **kw
    )


def _rows(path: Path) -> dict[str, list[dict[str, Any]]]:
    return {f: pq.read_table(path / f).to_pylist() for f in FILES}


def _touch(url: str, bid: str, sql_text: str) -> None:
    with psycopg.connect(url, autocommit=True) as c:
        c.execute(sql_text, (bid,))
        c.execute("update businesses set updated_at = now() where id = %s", (bid,))


def _items(url: str, export_id: str) -> dict[str, str]:
    with psycopg.connect(url) as c:
        return {
            str(b): s
            for b, s in c.execute(
                "select business_id, status from export_items where export_id = %s", (export_id,)
            )
        }


@pytest.mark.db
@needs_db
def test_incremental_export_matches_a_full_export(fresh_db: str, tmp_path: Path) -> None:
    ids = _seed(fresh_db, tmp_path)
    first = _export(fresh_db, tmp_path, incremental=True)  # no cache yet: full, builds the cache
    assert "changed" not in first.counts
    assert (tmp_path / "exports" / ".cache" / "state.json").exists()

    # Nothing changed: same files, nothing audited.
    same = _export(fresh_db, tmp_path, incremental=True)
    assert same.counts["changed"] == 0
    assert _rows(same.path) == _rows(first.path)
    assert _items(fresh_db, same.export_id) == {}

    # Bravo drops to tier C (Band 1 -> Band 2); Alpha loses its evidence (Band 1 -> Band 3).
    bravo, alpha = ids["Bravo Plumbing"], ids["Alpha Plumbing LLC"]
    _touch(fresh_db, bravo, "update scores set tier = 'C', total = 50 where business_id = %s")
    _touch(fresh_db, alpha, "delete from reasons where business_id = %s")
    inc = _export(fresh_db, tmp_path, incremental=True)
    full = _export(fresh_db, tmp_path / "full")  # a plain full export, no cache
    assert inc.counts["changed"] == 2
    assert _rows(inc.path) == _rows(full.path)
    assert {r["name"] for r in _rows(inc.path)[BAND2_FILES[0]]} >= {"Bravo Plumbing"}
    assert [r["name"] for r in _rows(inc.path)[BAND3_FILE]] == ["Alpha Plumbing LLC"]
    # Audit: only the two rows whose entry changed.
    assert _items(fresh_db, inc.export_id) == {bravo: "band2", alpha: "band3"}


@pytest.mark.db
@needs_db
def test_incremental_export_records_removed_rows_and_suppression(
    fresh_db: str, tmp_path: Path
) -> None:
    ids = _seed(fresh_db, tmp_path)
    _export(fresh_db, tmp_path, incremental=True)
    delta = ids["Delta Plumbing"]
    # Delta (tier C, Band 2) loses its phone: a hard block below the export tiers, so it is no
    # longer a candidate at all and is recorded as removed.
    _touch(fresh_db, delta, "update businesses set phone = null where id = %s")
    gone = _export(fresh_db, tmp_path, incremental=True)
    assert _items(fresh_db, gone.export_id) == {delta: "removed"}
    # Charlie (tier A) loses its phone: still a gate candidate, audited as blocked like a full
    # export would.
    charlie = ids["Charlie Plumbing"]
    _touch(fresh_db, charlie, "update businesses set phone = null where id = %s")
    blocked = _export(fresh_db, tmp_path, incremental=True)
    assert _items(fresh_db, blocked.export_id) == {charlie: "blocked"}
    # A suppression added after the cache was built still wins for unchanged rows.
    add_suppressions(fresh_db, [("phone_e164", "(214) 748-0102", "asked not to be called")], "t")
    sup = _export(fresh_db, tmp_path, incremental=True)
    assert sup.counts["changed"] == 0
    assert "Bravo Plumbing" not in {r["name"] for r in sup.records}
    assert sup.blocked_by["suppressed:phone_e164"] == 1


@pytest.mark.db
@needs_db
def test_store_status_writes_only_changed_rows(fresh_db: str, tmp_path: Path) -> None:
    ids = _seed(fresh_db, tmp_path)
    first = _export(fresh_db, tmp_path, incremental=True, store_status=True)
    assert first.counts["status_written"] == 4  # nothing stored before
    with psycopg.connect(fresh_db) as c:
        assert c.execute(
            "select compliance_status from businesses where id = %s", (ids["Bravo Plumbing"],)
        ).fetchone() == ("pass",)
    _touch(fresh_db, ids["Bravo Plumbing"], "update scores set tier = 'C' where business_id = %s")
    inc = _export(fresh_db, tmp_path, incremental=True, store_status=True)
    assert inc.counts["status_written"] == 1
    with psycopg.connect(fresh_db) as c:
        assert c.execute(
            "select compliance_status from businesses where id = %s", (ids["Bravo Plumbing"],)
        ).fetchone() == ("blocked",)


@pytest.mark.db
@needs_db
def test_prune_keeps_audit_rows_until_a_newer_full_export(fresh_db: str, tmp_path: Path) -> None:
    ids = _seed(fresh_db, tmp_path)
    base = _export(fresh_db, tmp_path, incremental=True)
    _touch(fresh_db, ids["Bravo Plumbing"], "update scores set tier = 'C' where business_id = %s")
    inc = _export(fresh_db, tmp_path, incremental=True)
    res = prune_exports(fresh_db, keep=1)
    assert res["items"] == 0  # the full export's audit is still the base for the incremental one
    assert len(_items(fresh_db, base.export_id)) == 4
    assert not (base.path / "leads.parquet").exists()  # its files go, as before
    full = _export(fresh_db, tmp_path, rebuild_cache=True)
    assert "changed" not in full.counts
    prune_exports(fresh_db, keep=1)
    assert _items(fresh_db, base.export_id) == {}
    assert _items(fresh_db, inc.export_id) == {}
    assert len(_items(fresh_db, full.export_id)) == 4


@pytest.mark.db
@needs_db
def test_incremental_score_only_scores_changed_rows(fresh_db: str, tmp_path: Path) -> None:
    from leads_engine.runs import recorded_run

    ids = _seed(fresh_db, tmp_path)

    def score(incremental: bool) -> dict[str, Any]:
        since = scoring.incremental_since(fresh_db, CFG) if incremental else None
        params: dict[str, Any] = {"model": "test"}
        if since is not None:
            params["since"] = since.isoformat()
        with recorded_run(fresh_db, "stage4.score", CFG.config_hash, dry_run=False,
                          budget_usd=0, params=params) as run:  # fmt: skip
            run.counts = scoring.run(fresh_db, CFG, since=since)
        return dict(run.counts)

    assert scoring.incremental_since(fresh_db, CFG) is None  # no full run yet
    assert score(False)["scored"] == 4
    assert score(True)["scored"] == 4  # the full run bumped every row it re-scored
    assert score(True)["scored"] == 0
    with psycopg.connect(fresh_db, autocommit=True) as c:
        c.execute(
            "update businesses set updated_at = now() where id = %s", (ids["Delta Plumbing"],)
        )
    assert score(True)["scored"] == 1


@pytest.mark.db
@needs_db
def test_export_folder_appears_only_when_complete(
    fresh_db: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """2026-12-28: an export killed half-way (out of memory) left a folder with Band 1/2 but no
    Band 3, which the status page read as Band 3 = 0. Now it stays a hidden .partial-* folder."""
    import os

    from leads_engine.compliance import export as ex

    _seed(fresh_db, tmp_path)
    ok = _export(fresh_db, tmp_path)
    assert ok.path is not None
    assert not ok.path.name.startswith(".")
    assert all((ok.path / f).exists() for f in FILES)
    assert (ok.path / "leads.csv").read_text() == ex.to_csv(ok.records)
    with psycopg.connect(fresh_db) as c:
        assert c.execute("select path from exports where id = %s", (ok.export_id,)).fetchone() == (
            str(ok.path),
        )

    def boom(*a: Any, **k: Any) -> Any:
        raise MemoryError

    monkeypatch.setattr(ex._Band3Spool, "finish", boom)
    with pytest.raises(MemoryError):
        _export(fresh_db, tmp_path)
    root = tmp_path / "exports"
    partial = [d for d in root.iterdir() if d.name.startswith(ex.PARTIAL)]
    assert len(partial) == 1
    assert [d for d in root.iterdir() if not d.name.startswith(".")] == [ok.path]
    with psycopg.connect(fresh_db) as c:
        assert c.execute("select count(*) from exports").fetchone() == (1,)

    # prune removes a partial folder once it is a day old.
    monkeypatch.undo()
    _export(fresh_db, tmp_path)
    prune_exports(fresh_db, keep=1)
    assert partial[0].exists()
    os.utime(partial[0], (0, 0))
    _export(fresh_db, tmp_path)
    prune_exports(fresh_db, keep=1)
    assert not partial[0].exists()
