import csv
import gzip
import json
from pathlib import Path
from typing import Any

import psycopg
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from leads_engine import db
from leads_engine.compliance.emails import sub_band, write_email_file
from leads_engine.compliance.export import BAND2_FILES, BAND3_FILE, SCHEMA
from tests.conftest import TEST_URL

pytestmark = pytest.mark.skipif(not TEST_URL, reason="TEST_DATABASE_URL not set")


def _rec(bid: str, band: str, email: str | None, **kw: Any) -> dict[str, Any]:
    r: dict[str, Any] = dict.fromkeys(SCHEMA.names)
    r.update(business_id=bid, name=f"Biz {bid}", country="US", phone_e164=f"+1512555{bid[-4:]}",
             email=email, email_status="site" if email else None, band=band,
             dial_band=band if band != "1" else "1-strong", website=f"https://www.{bid}.com/",
             compliance_status="pass" if band == "1" else f"band{band}", signals=["phone_only_booking"],
             why_reasons=[], other_locations=[], locations=1)  # fmt: skip
    r.update(kw)
    return r


def _write(p: Path, rows: list[dict[str, Any]]) -> None:
    pq.write_table(pa.Table.from_pylist(rows, schema=SCHEMA), p)


def test_email_file_has_gate_passing_rows_with_emails_minus_suppression(
    fresh_db: str, tmp_path: Path
) -> None:
    db.migrate(fresh_db)
    with psycopg.connect(fresh_db, autocommit=True) as conn:
        for mt, mv in (("email", "OPTOUT@b1c.com"), ("domain", "b3b.com"),
                       ("domain", "blocked-mail.com")):  # fmt: skip
            conn.execute(
                "insert into suppression(match_type, match_value, reason, source)"
                " values (%s, %s, 'opt-out', 'test')",
                (mt, mv),
            )
    _write(tmp_path / "leads.parquet", [
        _rec("b1a0001", "1", "hi@b1a.com", signals=["leave_message_text", "phone_only_booking"]),
        _rec("b1b0002", "1", None),
        _rec("b1c0003", "1", "optout@b1c.com"),
        _rec("b1d0004", "1", "x@b1d.com", dial_band="1-hours", signals=["limited_hours_text"]),
    ])  # fmt: skip
    _write(tmp_path / BAND2_FILES[0], [_rec("b2a0005", "2", "a@b2a.com"),
                                        _rec("b2b0006", "2", "z@blocked-mail.com")])  # fmt: skip
    _write(tmp_path / BAND3_FILE, [_rec("b3a0007", "3", "c@b3a.com"),
                                   _rec("b3b0008", "3", "d@b3b.com")])  # fmt: skip
    got = write_email_file(tmp_path, fresh_db)
    with gzip.open(tmp_path / "emails.csv.gz", "rt") as f:
        rows = list(csv.DictReader(f))
    assert [r["business_id"] for r in rows] == ["b1a0001", "b1d0004", "b2a0005", "b3a0007"]
    assert list(rows[0]) == ["business_id", "name", "phone_e164", "email", "email_status",
                             "dial_band", "band", "country"]  # fmt: skip
    c = got["counts"]
    assert c["email:US:band1"] == 2
    assert c["email:US:band2"] == 1
    assert c["email:US:band3"] == 1
    assert c["suppressed"] == 3
    assert c["email:US:1-strong: leave-a-message"] == 1
    assert c["email:US:1-hours"] == 1
    assert json.loads((tmp_path / "emails.json").read_text())["counts"] == c


def test_sub_band_uses_strongest_signal() -> None:
    assert sub_band("1-strong", ["phone_only_booking", "hiring_job_post"]) == (
        "1-strong: hiring receptionist"
    )
    assert sub_band("1-hiring-fresh", ["hiring_job_post"]) == "1-hiring-fresh"
    assert sub_band("1-hours", []) == "1-hours"
