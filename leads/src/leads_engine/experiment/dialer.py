"""Import AlphaCall dialer results (one row per call attempt) into `outcomes`.

Format: docs/ALPHACALL-OUTCOMES.md (template: config/alphacall_outcomes_template.csv).
- A lead is identified by `lead_id` (business_id from the export) or, when that's empty, by `phone`.
- `result` uses AlphaCall's words (connected, trial, paid, not_interested, wrong_number, ...), mapped to
  the outcomes dispositions below.
- Every call is stamped with the dial band its lead was exported under, so conversion is measured
  per band.
- A lead in a frozen experiment keeps its experiment id.
- `do_not_call` adds a permanent suppression.
- Every row is validated before anything is written; a bad row stops the whole import.
- Re-importing the same file changes nothing.
"""

from __future__ import annotations

import csv
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any

import psycopg

from leads_engine.compliance_commands import add_suppressions, normalize_match

REQUIRED = ("called_at", "result")
# AlphaCall result -> (disposition, demo_booked, trial_started, paid)
RESULTS: dict[str, tuple[str, bool, bool, bool]] = {
    "no_answer": ("no_answer", False, False, False),
    "voicemail": ("voicemail", False, False, False),
    "gatekeeper": ("gatekeeper", False, False, False),
    "connected": ("decision_maker", False, False, False),
    "callback": ("callback", False, False, False),
    "demo": ("decision_maker", True, False, False),
    "trial": ("decision_maker", True, True, False),
    "paid": ("decision_maker", True, True, True),
    "not_interested": ("not_interested", False, False, False),
    "has_answering_service": ("has_answering_service", False, False, False),
    "wrong_number": ("wrong_number", False, False, False),
    "closed": ("closed_or_not_business", False, False, False),
    "do_not_call": ("do_not_call", False, False, False),
}
ALIASES = {
    "not interested": "not_interested", "wrong number": "wrong_number", "no answer": "no_answer",
    "dnc": "do_not_call", "do not call": "do_not_call", "answered": "connected",
    "trial started": "trial", "converted": "paid", "closed_business": "closed",
}  # fmt: skip


def _result(raw: str, line: int) -> str:
    r = " ".join((raw or "").strip().lower().replace("-", " ").split())
    r = ALIASES.get(r, r.replace(" ", "_"))
    if r not in RESULTS:
        raise ValueError(f"line {line}: result {raw!r} not one of {sorted(RESULTS)}")
    return r


def parse(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open(newline="", encoding="utf-8-sig") as fh:
        reader = csv.DictReader(fh)
        cols = set(reader.fieldnames or [])
        missing = [c for c in REQUIRED if c not in cols]
        if missing or not ({"lead_id", "phone"} & cols):
            raise ValueError(
                f"missing columns: {missing or []} and one of lead_id/phone"
                " (template: config/alphacall_outcomes_template.csv)"
            )
        for line, rec in enumerate(reader, start=2):
            try:
                called = datetime.fromisoformat((rec.get("called_at") or "").strip())
            except ValueError:
                raise ValueError(f"line {line}: called_at is not an ISO date-time") from None
            if called.tzinfo is None:
                raise ValueError(f"line {line}: called_at needs a time zone (e.g. -05:00 or Z)")
            lead = (rec.get("lead_id") or "").strip()
            phone = normalize_match("phone_e164", rec["phone"]) if rec.get("phone") else ""
            if not lead and not phone:
                raise ValueError(f"line {line}: needs lead_id or phone")
            rows.append({
                "line": line, "lead_id": lead, "phone": phone, "called_at": called,
                "result": _result(rec.get("result") or "", line),
                "caller": (rec.get("caller") or "").strip(),
                "notes": (rec.get("notes") or "").strip() or None,
            })  # fmt: skip
    return rows


def import_dialer(url: str, path: Path, source: str) -> dict[str, int]:
    rows = parse(path)
    counts: Counter[str] = Counter(rows=len(rows))
    with psycopg.connect(url) as conn:
        ids = {r["lead_id"] for r in rows if r["lead_id"]}
        known = {
            str(r[0]): r[1]
            for r in conn.execute(
                "select id, phone from businesses where id::text = any(%s)", (sorted(ids),)
            )
        }
        by_phone: dict[str, list[str]] = {}
        phones = sorted({r["phone"] for r in rows if r["phone"] and not r["lead_id"]})
        for bid, ph in conn.execute(
            "select id, phone from businesses where phone = any(%s)", (phones,)
        ):
            by_phone.setdefault(ph, []).append(str(bid))
    resolved: list[tuple[dict[str, Any], str, str | None]] = []
    for r in rows:
        if r["lead_id"]:
            if r["lead_id"] not in known:
                raise ValueError(f"line {r['line']}: lead_id {r['lead_id']} is not in the database")
            resolved.append((r, r["lead_id"], known[r["lead_id"]]))
        else:
            hits = by_phone.get(r["phone"], [])
            if len(hits) != 1:
                raise ValueError(
                    f"line {r['line']}: phone {r['phone']} matches {len(hits)} leads; send lead_id"
                )
            resolved.append((r, hits[0], r["phone"]))

    with psycopg.connect(url) as conn, conn.transaction():
        for r, bid, _ in resolved:
            disp, demo, trial, paid = RESULTS[r["result"]]
            cur = conn.execute(
                "insert into outcomes (experiment_id, business_id, called_at, caller, disposition,"
                " demo_booked, trial_started, paid, notes, source)"
                " values ((select experiment_id from experiment_assignments where business_id = %s"
                "          limit 1), %s,%s,%s,%s,%s,%s,%s,%s,%s)"
                " on conflict (business_id, called_at) do nothing",
                (
                    bid,
                    bid,
                    r["called_at"],
                    r["caller"],
                    disp,
                    demo,
                    trial,
                    paid,
                    r["notes"],
                    source,
                ),
            )
            counts["inserted" if cur.rowcount else "already_imported"] += 1
            counts[f"result:{r['result']}"] += 1
        conn.execute(STAMP_BAND)
    dnc = [(r, bid, ph) for r, bid, ph in resolved if r["result"] == "do_not_call"]
    if dnc:
        sup = [("business_id", bid, "asked not to be called (AlphaCall)") for _, bid, _ in dnc]
        sup += [("phone_e164", ph, "asked not to be called (AlphaCall)") for _, _, ph in dnc if ph]
        counts["suppression_rows_added"] = add_suppressions(url, sup, f"outcomes:{source}")
    return dict(counts)


# The newest export at or before the call decides the band; else the newest export at all.
STAMP_BAND = """
update outcomes o set dial_band = coalesce(
  (select x.row->>'dial_band' from export_items x join exports e on e.id = x.export_id
    where x.business_id = o.business_id and x.row is not null and e.created_at <= o.called_at
    order by e.created_at desc limit 1),
  (select x.row->>'dial_band' from export_items x join exports e on e.id = x.export_id
    where x.business_id = o.business_id and x.row is not null
    order by e.created_at desc limit 1))
where o.dial_band is null
"""
