"""Gate + export (spec section 10). Every export re-runs the gate and re-reads suppression.

Two entry points:
- `check_all`: gate every scored business, store the result on `businesses` (browsing only).
- `run_export`: pick candidates, gate them, write the contract records (Parquet + CSV +
  manifest) and an audit row per candidate in `export_items`.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import shutil
import uuid
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, time
from pathlib import Path
from typing import Any

import psycopg
import pyarrow as pa
import pyarrow.parquet as pq
from psycopg import sql
from psycopg.rows import dict_row, tuple_row

from leads_engine.compliance.dedupe import (
    DUPLICATE_BLOCK,
    Member,
    add_locations,
    find_duplicates,
    key_hash,
    list_keys,
    member,
    merge_locations,
)
from leads_engine.compliance.gate import GateInput, GateResult, evaluate, suppression_hits
from leads_engine.compliance.openers import pick_opener
from leads_engine.config_loader import PHONE_RANK, TIER_RANK, AppConfig, CategoryConfig

# Spec section 10, in order. Tests assert this exact list.
CONTRACT_FIELDS: tuple[str, ...] = (
    "business_id", "name", "category", "country", "state", "city", "tz",
    "phone_e164", "phone_status", "line_type", "email", "email_status", "website",
    "owner_name", "score", "tier", "why_reasons", "opener", "best_call_window",
    "source", "license", "crawled_at", "verified_at", "compliance_status", "dial_band",
    "locations", "other_locations", "band", "niche_value", "signals", "walk_in",
)  # fmt: skip
# Max-database bands (owner, 2026-12-21), on every lead; dial Band 1, then 2, then 3, walk-in last.
# band: 1 = proven pain (passed the gate); 2 = weak or minor pain signals; 3 = right niche, no
# signal found (or no website). niche_value: the category's value weight x 100. signals: every
# evidenced signal found on their site. walk_in: walk-in business (car wash, oil change, dry
# cleaning), dialled last whatever the band.
# Multi-location companies are ONE lead (owner, 2026-12-21): `locations` counts the company's listed
# locations, `other_locations` lists the ones not dialled (the agent pitches covering all of them).
_LOCATION = pa.struct(
    [("city", pa.string()), ("state", pa.string()), ("postcode", pa.string()),
     ("address", pa.string()), ("phone_e164", pa.string())]
)  # fmt: skip
JSON_FIELDS = frozenset({"why_reasons", "other_locations", "signals"})

_REASON = pa.struct(
    [("signal", pa.string()), ("evidence", pa.string()), ("source_url", pa.string())]
)
SCHEMA = pa.schema(
    [
        (
            f,
            pa.list_(_REASON)
            if f == "why_reasons"
            else pa.list_(_LOCATION)
            if f == "other_locations"
            else pa.list_(pa.string())
            if f == "signals"
            else pa.bool_()
            if f == "walk_in"
            else pa.float64()
            if f == "score"
            else pa.int32()
            if f in ("locations", "niche_value")
            else pa.string(),
        )
        for f in CONTRACT_FIELDS
    ]
)

# Candidates with everything the gate and the contract need. `{where}` is a Composable
# built from whitelisted fragments (explorer.queries.build_where) with bound parameters.
CANDIDATES = """
select b.id, b.name, b.category, b.country, b.state, b.city, b.postcode, b.address, b.tz, b.website, b.domain,
       b.flags, b.source, b.licenses, b.source_datasets, b.crawled_at, b.email_status,
       b.niche_batch, b.subcategory,
       s.total, s.tier, s.dead_reason,
       p.e164, coalesce(p.status, 'none') as phone_status, coalesce(p.flags, '{{}}') as phone_flags,
       p.line_type, p.verified_at,
       e.email, e.origin as email_origin,
       coalesce(r.n, 0) as n_reasons, coalesce(r.reasons, '[]'::jsonb) as reasons
from businesses b
join scores s on s.business_id = b.id
left join phones p on p.business_id = b.id and p.e164 = b.phone
left join lateral (
  select count(*) as n,
         jsonb_agg(jsonb_build_object('signal', x.signal, 'evidence', x.evidence, 'source_url', x.source_url)
                   order by x.weight desc, x.id) as reasons
  from reasons x
  where x.business_id = b.id and x.weight > 0 and coalesce(x.evidence, '') <> '' and x.source_url is not null
) r on true
left join lateral (
  select m.email, m.origin from emails m
  where m.business_id = b.id and m.origin = 'business_site' and m.syntax_ok
  order by m.domain_matches_site desc, m.is_role_based desc, m.email
  limit 1
) e on true
where {where}
"""

_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def best_call_window(
    cat: CategoryConfig | None, tz: str | None, earliest: time | None = None
) -> str | None:
    """'Mon-Fri 08:00-09:00, 16:00-18:00 (America/Chicago)' from the category config. `earliest`:
    the country's first legal calling time; windows are clipped to it (and dropped if empty)."""
    if cat is None or tz is None:
        return None
    parts = []
    for w in cat.best_call_windows:
        start = max(w.start, earliest) if earliest else w.start
        if start >= w.end:
            continue
        idx = sorted(_DAYS.index(d.value) for d in w.days)
        contiguous = idx == list(range(idx[0], idx[-1] + 1))
        days = (
            f"{_DAYS[idx[0]].title()}-{_DAYS[idx[-1]].title()}"
            if contiguous and len(idx) > 1
            else ",".join(_DAYS[i].title() for i in idx)
        )
        parts.append((days, f"{start:%H:%M}-{w.end:%H:%M}"))
    if not parts:
        return None
    grouped: dict[str, list[str]] = {}
    for days, span in parts:
        grouped.setdefault(days, []).append(span)
    text = "; ".join(f"{d} {', '.join(spans)}" for d, spans in grouped.items())
    return f"{text} ({tz})"


def load_suppression(conn: psycopg.Connection[Any]) -> dict[str, set[str]]:
    out: dict[str, set[str]] = {
        "business_id": set(),
        "phone_e164": set(),
        "email": set(),
        "domain": set(),
    }
    with conn.cursor(row_factory=tuple_row) as cur:
        for mt, mv in cur.execute("select match_type, match_value from suppression"):
            out.setdefault(mt, set()).add(mv.lower() if mt in {"email", "domain"} else mv)
    return out


def gate_input(row: dict[str, Any], suppression: dict[str, set[str]]) -> GateInput:
    return GateInput(
        business_id=str(row["id"]),
        country=row["country"],
        tier=row["tier"],
        dead_reason=row["dead_reason"],
        phone_e164=row["e164"],
        phone_status=row["phone_status"],
        phone_flags=tuple(row["phone_flags"] or ()),
        line_type=row["line_type"],
        business_flags=tuple(row["flags"] or ()),
        source=row["source"],
        licenses=tuple(row["licenses"] or ()),
        n_reasons=row["n_reasons"],
        domain=row["domain"],
        email=row["email"],
        email_origin=row["email_origin"],
        niche_batch=row.get("niche_batch"),
        reason_signals=tuple(r["signal"] for r in row["reasons"]),
        state=row.get("state"),
        suppression=suppression,
    )


def _earliest(cfg: AppConfig, country: str | None) -> time | None:
    rules = cfg.compliance.countries.get(country or "")  # type: ignore[call-overload]
    return rules.calling_earliest if rules else None


# Dial bands (owner, 2026-12-20), tagged on every exported record and stamped on call outcomes.
STRONG_PAIN = frozenset(
    {"leave_message_text", "hiring_receptionist", "hiring_job_post", "phone_only_booking"}
)
BAND2_STATUS = "band2_test_arm"
BAND3_STATUS = "band3_no_signal"
BAND2_FILES = ("band2_weak_signals.parquet", "band2_weak_signals.csv")
# Band 3 can run to millions of rows: Parquet only (CSV slices are cut from it), never audited.
BAND3_FILE = "band3_no_signal.parquet"
# Bands 2 and 3 may carry only these blocks (nothing is dropped for low pain, low score or a phone
# that is listed but not yet seen on their site). Every other block is a hard block: suppression,
# Quebec, no or invalid phone, foreign/toll-free, shared phone, dead (chain, closed, parked site,
# answering service), country, source/licence.
_LOWER_BAND_BLOCKS = frozenset(
    {
        "tier_below_B",
        "no_pain_evidence",
        "no_evidence_reasons",
        "business_flag:phone_not_on_site",
        "business_flag:website_mismatch",
    }
)
# The phone statuses a lower-band lead may have, as the export labels them.
PHONE_LABEL = {"unverified": "listed"}


def dial_band(signals: Iterable[str], flags: Iterable[str] = ()) -> str:
    """1-hiring-fresh: a matched receptionist ad posted within 14 days (top priority).
    1-strong: voicemail / hiring / phone-only. 1-hours: limited hours is the only pain signal."""
    if "hiring_fresh" in set(flags):
        return "1-hiring-fresh"
    return "1-strong" if STRONG_PAIN & set(signals) else "1-hours"


def lower_band(res: GateResult, inp: GateInput) -> str | None:
    """'2' (evidenced signals, but not proven pain), '3' (no signal found) or None (hard block,
    or not blocked at all)."""
    if res.status != "blocked" or not res.blocks:
        return None
    if not all(b in _LOWER_BAND_BLOCKS or b.startswith("phone_status_below_") for b in res.blocks):
        return None
    if not inp.phone_e164 or PHONE_RANK.get(inp.phone_status, 0) < PHONE_RANK["unverified"]:
        return None
    return "2" if inp.n_reasons >= 1 else "3"


def is_band2(res: GateResult, inp: GateInput, cfg: AppConfig) -> bool:
    return lower_band(res, inp) == "2"


def _iso(v: datetime | None) -> str | None:
    return v.isoformat() if v else None


def contract_record(row: dict[str, Any], cfg: AppConfig) -> dict[str, Any]:
    """The exported record. Only called for rows that passed the gate."""
    cat = cfg.categories.get(row["category"])
    reasons = [dict(r) for r in row["reasons"][: cfg.compliance.export.max_reasons]]
    # No opener when the listing's name isn't on the website: the caller may reach a firm with
    # another name, and an opener that names the wrong business is worse than none.
    opener = (
        None
        # Quebec: the opener templates are English; a French-speaking owner gets no opener until
        # French templates exist (owner decision 2026-12-20: Quebec included).
        if "name_not_on_site" in (row["flags"] or ())
        or (row["country"] == "CA" and row["state"] == "QC")
        else pick_opener(
            cat,
            (r["signal"] for r in row["reasons"]),
            cfg.scoring.signal_weights,
            row["name"],
            row["city"],
        )
    )
    return {
        "business_id": str(row["id"]),
        "name": row["name"],
        "category": row["category"],
        "country": row["country"],
        "state": row["state"],
        "city": row["city"],
        "tz": row["tz"],
        "phone_e164": row["e164"],
        "phone_status": row["phone_status"],
        "line_type": row["line_type"] or "unknown",
        "email": row["email"],
        "email_status": row["email_status"] if row["email"] else "none",
        "website": row["website"],
        "owner_name": None,  # not collected: no public business-role source yet
        "score": float(row["total"]),
        "tier": row["tier"],
        "why_reasons": reasons,
        "opener": opener[0] if opener else None,
        "best_call_window": best_call_window(cat, row["tz"], _earliest(cfg, row["country"])),
        "source": row["source"],
        "license": ", ".join(row["licenses"]),
        "crawled_at": _iso(row["crawled_at"]),
        "verified_at": _iso(row["verified_at"]),
        "compliance_status": "pass",
        "dial_band": dial_band((r["signal"] for r in row["reasons"]), row["flags"] or ()),
        "locations": 1,
        "other_locations": [],
        "band": "1",
        "niche_value": round(100 * cat.value_weight) if cat else None,
        "signals": sorted({r["signal"] for r in row["reasons"]}),
        "walk_in": bool(cat and cat.walk_in),
    }


def band_record(row: dict[str, Any], cfg: AppConfig, band: str) -> dict[str, Any]:
    """A Band 2 or 3 lead: the contract record, labelled with its band."""
    rec = contract_record(row, cfg)
    return {
        **rec,
        "phone_status": PHONE_LABEL.get(rec["phone_status"], rec["phone_status"]),
        "compliance_status": BAND2_STATUS if band == "2" else BAND3_STATUS,
        "dial_band": band,
        "band": band,
    }


def _stream(
    conn: psycopg.Connection[Any], where: sql.Composable, params: list[Any], tail: str = ""
) -> psycopg.ServerCursor[dict[str, Any]]:
    cur = conn.cursor(name=f"gate_{uuid.uuid4().hex[:8]}", row_factory=dict_row)
    cur.itersize = 5_000
    cur.execute(sql.SQL(CANDIDATES).format(where=where) + sql.SQL(tail), params)
    return cur


def gate_one(
    conn: psycopg.Connection[Any], business_id: Any, cfg: AppConfig
) -> dict[str, Any] | None:
    """Live gate for one lead (explorer detail). None if the lead isn't scored."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(sql.SQL(CANDIDATES).format(where=sql.SQL("b.id = %s")), [business_id])
        row = cur.fetchone()
        if row is None:
            return None
        values = [str(row["id"]), row["e164"], (row["email"] or "").lower(), row["domain"]]
        supp: dict[str, set[str]] = {}
        with conn.cursor(row_factory=tuple_row) as sc:  # callers' pools may default to dict rows
            sc.execute(
                "select match_type, match_value from suppression where match_value = any(%s)",
                (values,),
            )
            for mt, mv in sc:
                supp.setdefault(mt, set()).add(mv)
    res = evaluate(gate_input(row, supp), cfg.compliance)
    opener = contract_record(row, cfg)["opener"] if res.status in ("pass", "pending") else None
    return {
        "status": res.status,
        "blocks": list(res.blocks),
        "warnings": list(res.warnings),
        "opener": opener,
    }


# ---------------------------------------------------------------- check_all


def check_all(url: str, cfg: AppConfig) -> dict[str, Any]:
    """Gate every scored business and store status + blocks on `businesses`."""
    counts: Counter[str] = Counter()
    with psycopg.connect(url) as rconn, psycopg.connect(url) as conn, conn.transaction():
        supp = load_suppression(conn)
        conn.execute(
            "create temp table stage_gate (business_id uuid, status text, blocks text[]) on commit drop"
        )
        cur = _stream(rconn, sql.SQL("true"), [])
        results: list[tuple[Any, str, str, tuple[str, ...]]] = []
        members: list[Member] = []
        for row in cur:
            inp = gate_input(row, supp)
            res = evaluate(inp, cfg.compliance)
            if res.status in ("pass", "pending"):
                members.append(member(row, res.status))
            elif is_band2(res, inp, cfg):
                members.append(member(row, "band2"))
            results.append((row["id"], row["tier"], res.status, res.blocks))
        cur.close()
        dup_of, by_kind = find_duplicates(members)
        counts.update({f"dedupe:{k}": v for k, v in by_kind.items()})
        with conn.cursor().copy("copy stage_gate (business_id, status, blocks) from stdin") as cp:
            for bid, tier, status, blocks in results:
                if str(bid) in dup_of:
                    status, blocks = "blocked", (*blocks, DUPLICATE_BLOCK)
                res = GateResult(status, blocks, ())
                cp.write_row([bid, res.status, list(res.blocks)])
                counts[res.status] += 1
                if res.status == "pass":
                    counts[f"pass_tier_{tier}"] += 1
                for b in res.blocks:
                    counts[
                        f"block:{b.split(':')[0] if b.startswith('phone_flag:foreign') else b}"
                    ] += 1
        conn.execute(
            "update businesses b set compliance_status = g.status, compliance_blocks = g.blocks,"
            " compliance_checked_at = now() from stage_gate g where g.business_id = b.id"
            # Only rows whose result changed: rewriting all 726k rows every refresh bloated the table.
            " and (b.compliance_status is distinct from g.status"
            "      or b.compliance_blocks is distinct from g.blocks)"
        )
    with psycopg.connect(url, autocommit=True) as c:
        c.execute("analyze businesses")
    return dict(counts)


# ---------------------------------------------------------------- export


@dataclass
class ExportResult:
    export_id: str
    counts: dict[str, int]
    blocked_by: dict[str, int]
    path: Path | None
    records: list[dict[str, Any]] = field(default_factory=list)


def tiers_at_or_above(min_tier: str) -> list[str]:
    return [t for t, r in TIER_RANK.items() if r >= TIER_RANK[min_tier]]


def _csv_writer(f: Any) -> csv.DictWriter[str]:
    w = csv.DictWriter(f, fieldnames=list(CONTRACT_FIELDS), lineterminator="\n")
    w.writeheader()
    return w


def _csv_row(r: dict[str, Any]) -> dict[str, Any]:
    return {k: json.dumps(v) if k in JSON_FIELDS else v for k, v in r.items()}


def write_csv(records: Iterable[dict[str, Any]], path: Path) -> None:
    """Like `to_csv`, streamed to `path` (a full export's CSVs run to hundreds of MB)."""
    with path.open("w", encoding="utf-8", newline="") as f:
        w = _csv_writer(f)
        for r in records:
            w.writerow(_csv_row(r))


def to_csv(records: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=list(CONTRACT_FIELDS), lineterminator="\n")
    w.writeheader()
    for r in records:
        w.writerow({k: json.dumps(v) if k in JSON_FIELDS else v for k, v in r.items()})
    return buf.getvalue()


@dataclass(slots=True)
class _Cand:
    """One business on the gate's candidate list (a Band 1 pass, a blocked or pending tier >= B
    candidate, or Band 2), with everything the dedupe and the write step need. Cached between
    exports, so an incremental export re-gates only the businesses that changed. A Band 2 cand
    carries no record or probe: its record is spooled to disk (`_Band2Spool`), as Band 2 runs to
    over a million rows (2026-12-31: the export was OOM-killed holding them all in memory)."""

    bid: str
    hf: bool
    total: float
    kind: str  # "item" (gate candidate, audited) | "band2"
    status: str
    blocks: tuple[str, ...]
    warnings: tuple[str, ...]
    rec: dict[str, Any] | None
    probe: dict[str, Any] | None
    member: Member | None
    datasets: tuple[str, ...]

    def inp(self) -> GateInput:
        """The fields the write-time suppression check reads (items only)."""
        p = self.probe or {}
        return GateInput(
            business_id=self.bid, country=p["country"], tier=p["tier"], dead_reason=None,
            phone_e164=p["phone_e164"], phone_status=p["phone_status"], phone_flags=(),
            line_type=None, business_flags=(), source=p["source"], licenses=(), n_reasons=0,
            domain=p["domain"], email=p["email"],
        )  # fmt: skip


_CAND_SCHEMA = pa.schema(
    [("bid", pa.string()), ("hf", pa.bool_()), ("total", pa.float64()), ("kind", pa.string()),
     ("status", pa.string()), ("blocks", pa.list_(pa.string())), ("warnings", pa.list_(pa.string())),
     ("rec", pa.string()), ("probe", pa.string()), ("member", pa.string()),
     ("datasets", pa.list_(pa.string()))]
)  # fmt: skip
CACHE_DIR = ".cache"  # under the exports folder: the previous export's gate results
# 2: Band 2 records in band2.parquet, list keys as key_hash ints, audit hashes as ints.
CACHE_VERSION = 2


def _cand_row(c: _Cand) -> dict[str, Any]:
    m = c.member
    return {
        "bid": c.bid, "hf": c.hf, "total": c.total, "kind": c.kind, "status": c.status,
        "blocks": list(c.blocks), "warnings": list(c.warnings),
        "rec": json.dumps(c.rec, default=str) if c.rec is not None else None,
        "probe": json.dumps(c.probe) if c.probe is not None else None,
        "member": json.dumps([m.business_id, m.keys, m.rank, m.location]) if m else None,
        "datasets": list(c.datasets),
    }  # fmt: skip


def _cand_from(r: dict[str, Any]) -> _Cand:
    m = None
    if r["member"]:
        bid, keys, rank, loc = json.loads(r["member"])
        m = Member(bid, tuple(keys), tuple(rank), loc)
    return _Cand(
        r["bid"], r["hf"], r["total"], r["kind"], r["status"], tuple(r["blocks"] or ()),
        tuple(r["warnings"] or ()), json.loads(r["rec"]) if r["rec"] else None,
        json.loads(r["probe"]) if r["probe"] else None, m, tuple(r["datasets"] or ()),
    )  # fmt: skip


def _cand_order(c: _Cand) -> tuple[bool, float, str]:
    return (not c.hf, -c.total, c.bid)  # = the stream's order by hiring_fresh desc, total desc, id


@dataclass
class _Collected:
    cands: list[_Cand] = field(default_factory=list)
    gate: dict[str, tuple[str, tuple[str, ...]]] = field(default_factory=dict)  # stored status
    band3: int = 0
    attributions: set[str] = field(default_factory=set)


def _collect(
    rows: Iterable[dict[str, Any]], cfg: AppConfig, supp: dict[str, set[str]], tiers: list[str],
    b3: _Band3Spool | None, keep_gate: bool, b2: _Band2Spool,
) -> _Collected:  # fmt: skip
    """Gate each candidate row: Band 1 / tier >= B candidates are kept in memory, Band 2 keeps a
    slim cand in memory and its record goes to `b2`, Band 3 is streamed to `b3` (None: dry run,
    counted only)."""
    out = _Collected()
    for row in rows:
        inp = gate_input(row, supp)
        res = evaluate(inp, cfg.compliance)
        bid = inp.business_id
        if keep_gate:
            out.gate[bid] = (res.status, res.blocks)
        hf = "hiring_fresh" in (row["flags"] or ())
        datasets = tuple(row["source_datasets"] or ())
        probe = {"country": row["country"], "tier": row["tier"], "phone_e164": row["e164"],
                 "phone_status": row["phone_status"], "source": row["source"],
                 "domain": row["domain"], "email": row["email"]}  # fmt: skip
        if res.status == "pass":
            out.cands.append(_Cand(bid, hf, float(row["total"]), "item", res.status, res.blocks,
                                   res.warnings, contract_record(row, cfg), probe,
                                   member(row, "pass"), datasets))  # fmt: skip
            out.attributions.update(datasets)
            continue
        band = lower_band(res, inp)
        if band == "2":
            b2.add({**band_record(row, cfg, "2"), "_hf": hf, "_total": float(row["total"])})
            out.cands.append(_Cand(bid, hf, float(row["total"]), "band2", res.status, res.blocks,
                                   res.warnings, None, None, member(row, "band2"), datasets))  # fmt: skip
            out.attributions.update(datasets)
        elif band == "3":
            out.band3 += 1
            if b3 is not None:
                keys = [key_hash(k) for k in list_keys(row)]
                b3.add({**band_record(row, cfg, "3"), "_keys": keys, "_domain": row["domain"],
                        "_postcode": row["postcode"], "_address": row["address"], "_hf": hf,
                        "_datasets": list(datasets)})  # fmt: skip
                out.attributions.update(datasets)
        elif row["tier"] in tiers:
            out.cands.append(_Cand(bid, hf, float(row["total"]), "item", res.status, res.blocks,
                                   res.warnings, None, probe, None, datasets))  # fmt: skip
    return out


class _Audit:
    """export_items rows. A full export audits every row; an incremental one only the rows whose
    audit entry changed since the previous export, plus `removed` for rows no longer handed out.
    A business's band at any moment is its newest audit row with a record (outcome stamping
    already reads it that way)."""

    def __init__(self, export_id: str, prev: dict[str, int] | None) -> None:
        self.export_id = export_id
        self.prev = prev
        self.now: dict[str, int] = {}
        self.written = 0

    def write(self, cp: Any, bid: str, status: str, blocks: Iterable[str],
              warnings: Iterable[str], row: str | None) -> None:  # fmt: skip
        blocks, warnings = list(blocks), list(warnings)
        h = int.from_bytes(
            hashlib.blake2b(f"{status}|{blocks}|{warnings}|{row}".encode(), digest_size=8).digest(),
            "big",
            signed=True,
        )
        self.now[bid] = h
        if self.prev is None or self.prev.get(bid) != h:
            cp.write_row([self.export_id, bid, status, blocks, warnings, row])
            self.written += 1

    def removed(self, cp: Any) -> int:
        gone = [bid for bid in (self.prev or {}) if bid not in self.now]
        for bid in gone:
            cp.write_row([self.export_id, bid, "removed", [], [], None])
        return len(gone)


@dataclass
class _Cache:
    root: Path

    @property
    def ok(self) -> bool:
        files = ("state.json", "cands.parquet", "band2.parquet", "band3.parquet", "audit.parquet")
        return all((self.root / f).exists() for f in files) and (
            self.state().get("cache_version") == CACHE_VERSION
        )

    def state(self) -> dict[str, Any]:
        return dict(json.loads((self.root / "state.json").read_text()))

    def cands(self) -> list[_Cand]:
        f = pq.ParquetFile(self.root / "cands.parquet")
        return [_cand_from(r) for b in f.iter_batches(batch_size=20_000) for r in b.to_pylist()]

    def audit(self) -> dict[str, int]:
        t = pq.read_table(self.root / "audit.parquet")
        return dict(zip(t.column("bid").to_pylist(), t.column("h").to_pylist(), strict=True))

    def save(self, state: dict[str, Any], cands: list[_Cand], band2: Path, band3: Path,
             audit: dict[str, int]) -> None:  # fmt: skip
        """Written to a fresh folder, then swapped in, so a crash never leaves a mixed cache."""
        new = self.root.with_name(self.root.name + ".new")
        if new.exists():
            shutil.rmtree(new)
        new.mkdir(parents=True)
        with pq.ParquetWriter(new / "cands.parquet", _CAND_SCHEMA) as w:
            for i in range(0, len(cands), 20_000):
                w.write_table(pa.Table.from_pylist([_cand_row(c) for c in cands[i : i + 20_000]],
                                                   schema=_CAND_SCHEMA))  # fmt: skip
        for spool, name, schema in ((band2, "band2.parquet", _BAND2_SPOOL_SCHEMA),
                                    (band3, "band3.parquet", _BAND3_SPOOL_SCHEMA)):  # fmt: skip
            if spool.exists():
                shutil.copyfile(spool, new / name)
            else:
                pq.write_table(schema.empty_table(), new / name)
        pq.write_table(pa.table({"bid": pa.array(list(audit), pa.string()),
                                 "h": pa.array(list(audit.values()), pa.int64())}),
                       new / "audit.parquet")  # fmt: skip
        (new / "state.json").write_text(json.dumps(state, default=str))
        old = self.root.with_name(self.root.name + ".old")
        if old.exists():
            shutil.rmtree(old)
        if self.root.exists():
            self.root.rename(old)
        new.rename(self.root)
        if old.exists():
            shutil.rmtree(old)


def _merge_spool(cache: Path, fresh: Path, changed: Path, out: Path, score: str) -> None:
    """The cached Band 2 or 3 rows minus the changed businesses, plus the changed businesses' new
    rows, in the stream's order (hiring_fresh first, then score, then id)."""
    import duckdb

    parts = ["select * from read_parquet($cache) where business_id not in"
             " (select bid from read_parquet($changed))"]  # fmt: skip
    params: dict[str, str] = {"cache": str(cache), "changed": str(changed)}
    if fresh.exists():
        parts.append("select * from read_parquet($fresh)")
        params["fresh"] = str(fresh)
    q = " union all by name ".join(parts)
    con = duckdb.connect()
    con.execute("set preserve_insertion_order = false")
    con.execute(
        f"copy (select * from ({q}) order by _hf desc, {score} desc, business_id)"  # noqa: S608
        f" to '{out}' (format parquet)",
        params,
    )


def run_export(
    url: str,
    cfg: AppConfig,
    *,
    where: sql.Composable,
    params: list[Any],
    origin: str,
    out_root: Path,
    run_id: str | None = None,
    limit: int | None = None,
    dry_run: bool = False,
    request: dict[str, Any] | None = None,
    incremental: bool = False,
    store_status: bool = False,
    rebuild_cache: bool = False,
) -> ExportResult:
    """Gate the candidates matched by `where` (alias `b` = businesses) and export the passes.

    Every scored tier is read: passes (tier >= min_tier with pain evidence) go to leads.*, and band 2
    (clean and evidenced but no pain signal, any tier) to band2_weak_signals.*. Only tier >= min_tier
    rows and band 2 rows are audited in export_items, so the audit doesn't grow with the universe.

    `incremental` (whole-universe CLI exports only): reuse the previous export's gate results
    (data/exports/.cache) and re-gate only businesses whose row changed since that export was
    built. Dedupe, locations and the write-time suppression check still run over every row, so
    the files are the same as a full export's; the audit records only what changed. Falls back
    to a full export when there is no cache or the config changed. `store_status`: also write
    the browsing status (`businesses.compliance_status`) of the re-gated rows and of rows whose
    duplicate status flipped (an incremental `compliance check`). `rebuild_cache`: a full export
    that also rebuilds the cache (the full pass at the end of a crawl wave).
    """
    export_id = str(uuid.uuid4())
    tiers = tiers_at_or_above(cfg.compliance.export.min_tier)
    full_where = sql.SQL("({})").format(where)
    # Top priority first: a fresh (<= 14 days) receptionist ad, then score.
    tail = " order by ('hiring_fresh' = any(b.flags)) desc, s.total desc, b.id" + (
        " limit %s" if limit else ""
    )
    qparams = [*params, *([limit] if limit else [])]
    counts: Counter[str] = Counter()
    blocked_by: Counter[str] = Counter()
    warned: Counter[str] = Counter()
    out_root.mkdir(parents=True, exist_ok=True)
    b3 = _Band3Spool(out_root / f".band3-{export_id}.parquet")
    b2 = _Band2Spool(out_root / f".band2-{export_id}.parquet")
    cache = _Cache(out_root / CACHE_DIR)
    use_cache = incremental and not rebuild_cache and not dry_run and limit is None and cache.ok
    if use_cache and cache.state().get("config_hash") != cfg.config_hash:
        use_cache = False
    keep_cache = (incremental or rebuild_cache) and not dry_run and limit is None
    prev_audit = cache.audit() if use_cache else None
    prev_state = cache.state() if use_cache else {}
    mode = "incremental" if use_cache else "full"

    with psycopg.connect(url) as rconn, psycopg.connect(url) as conn:
        supp = load_suppression(conn)
        # The cache is "as of" this moment, or the start of the oldest open write transaction if
        # that is earlier: rows it commits later carry an older updated_at and must not be missed.
        as_of = conn.execute(
            "select least(now(), (select min(xact_start) from pg_stat_activity"
            " where datname = current_database() and backend_xid is not null"
            " and pid <> pg_backend_pid()))"
        ).fetchone()[0]  # type: ignore[index]
        conn.commit()
        changed: set[str] = set()
        if use_cache:
            rconn.execute(
                "create temp table export_changed as select id from businesses"
                " where updated_at > %s",
                (prev_state["as_of"],),
            )
            changed = {str(r[0]) for r in rconn.execute("select id from export_changed")}
            fresh_b3 = _Band3Spool(out_root / f".band3-{export_id}-changed.parquet")
            fresh_b2 = _Band2Spool(out_root / f".band2-{export_id}-changed.parquet")
            cur = _stream(rconn, sql.SQL("b.id in (select id from export_changed)"), [], tail)
            got = _collect(cur, cfg, supp, tiers, fresh_b3, store_status, fresh_b2)
            cur.close()
            fresh_b3.close()
            fresh_b2.close()
            ids_file = out_root / f".changed-{export_id}.parquet"
            pq.write_table(pa.table({"bid": pa.array(sorted(changed), pa.string())}), ids_file)
            _merge_spool(cache.root / "band3.parquet", fresh_b3.tmp, ids_file, b3.tmp, "score")
            _merge_spool(cache.root / "band2.parquet", fresh_b2.tmp, ids_file, b2.tmp, "_total")
            fresh_b3.discard()
            fresh_b2.discard()
            ids_file.unlink(missing_ok=True)
            kept_old = [c for c in cache.cands() if c.bid not in changed]
            cands = sorted(kept_old + got.cands, key=_cand_order)
            import duckdb

            con = duckdb.connect()
            got.band3 = int(con.execute("select count(*) from read_parquet(?)", [str(b3.tmp)])
                            .fetchone()[0])  # type: ignore[index]  # fmt: skip
            got.attributions.update(
                r[0] for r in con.execute(
                    "select distinct unnest(_datasets) from read_parquet(?)", [str(b3.tmp)]
                ).fetchall() if r[0]
            )  # fmt: skip
            got.attributions.update(
                d for c in cands if c.rec is not None or c.kind == "band2" for d in c.datasets
            )
            counts["changed"] = len(changed)
        else:
            cur = _stream(rconn, full_where, qparams, tail)
            got = _collect(cur, cfg, supp, tiers, None if dry_run else b3, store_status, b2)
            cur.close()
            b2.close()
            cands = got.cands
        attributions = got.attributions
        counts["band3_candidates"] = got.band3

        items = [(c.inp(), GateResult(c.status, c.blocks, c.warnings), c.rec)
                 for c in cands if c.kind == "item"]  # fmt: skip
        band2_ids = {c.bid for c in cands if c.kind == "band2"}
        counts["band2_candidates"] = len(band2_ids)
        members = [c.member for c in cands if c.member is not None]

        # One row per business on the list (name/postcode, phone, domain+city, domain+name).
        dup_of, by_kind = find_duplicates(members)
        counts.update({f"dedupe:{k}": v for k, v in by_kind.items()})
        counts["duplicates_removed"] = len(dup_of)
        dup_block = GateResult("blocked", (DUPLICATE_BLOCK,), ())
        items = [
            (inp, dup_block, None) if inp.business_id in dup_of else (inp, res, rec)
            for inp, res, rec in items
        ]
        band2_ids -= dup_of.keys()
        counts["band2_candidates"] = len(band2_ids)
        # Band 3, best score first: a row whose phone, name+postcode or domain is already on the
        # list (any band) is a duplicate listing; it counts as another location of the kept lead.
        owner = {k: m.business_id for m in members if m.business_id not in dup_of for k in m.keys}
        b3_dups, b3_locs = b3.resolve(owner)
        del owner  # one key per Band 3 listing: millions of entries
        counts["band3_duplicates"] = len(b3_dups)
        # Only records that gain locations are copied (the cache keeps the undeduped originals);
        # nothing else mutates a record, so the rest are shared with the cache. Band 2 records are
        # on disk: their new locations are collected here (`b2_locs`) and applied as they stream.
        touched = set(dup_of.values()) | set(b3_locs)
        kept = {
            inp.business_id: dict(rec) if inp.business_id in touched else rec
            for inp, _, rec in items
            if rec is not None
        }
        b2_locs: dict[str, dict[str, Any]] = {b: {} for b in touched & band2_ids}
        items = [(inp, res, kept.get(inp.business_id) if rec is not None else None)
                 for inp, res, rec in items]  # fmt: skip
        by_id = {m.business_id: m for m in members}
        add_locations({**kept, **b2_locs}, dup_of, by_id)
        b2_b3locs: dict[str, list[dict[str, Any]]] = {}
        for bid, locs in list(b3_locs.items()):
            if bid in kept:
                merge_locations(kept[bid], by_id[bid].location, locs)
                del b3_locs[bid]
            elif bid in band2_ids:
                b2_b3locs[bid] = b3_locs.pop(bid)
        counts["multi_location_leads"] = sum(1 for r in kept.values() if r["locations"] > 1)

        audit = _Audit(export_id, prev_audit)
        with conn.transaction():
            # Re-read suppression at write time: an opt-out recorded while we gated still wins.
            fresh = load_suppression(conn)
            final: list[tuple[str, GateResult, dict[str, Any] | None]] = []
            for inp, res, rec in items:
                bid = inp.business_id
                if rec is not None:
                    hits = suppression_hits(replace(inp, suppression=fresh))
                    if hits:
                        res, rec = GateResult("blocked", tuple(hits), res.warnings), None
                final.append((bid, res, rec))
                counts["candidates"] += 1
                counts[res.status] += 1
                for b in res.blocks:
                    blocked_by[
                        "phone_flag:foreign" if b.startswith("phone_flag:foreign") else b
                    ] += 1
                if rec is not None:
                    warned.update(res.warnings)
            records = [rec for _, _, rec in final if rec is not None]
            # Band 2 is dialled too (test arm): suppression wins there as well. Streamed from the
            # spool: records, audit rows and both files are written one batch at a time.
            b2_pass = _Band2Pass(b2, dup_of, b2_locs, b2_b3locs, by_id, fresh, counts)
            path: Path | None = None
            if dry_run:
                b2_pass.run()
            else:
                path = _write_files(
                    out_root,
                    export_id,
                    records,
                    cfg,
                    counts,
                    blocked_by,
                    warned,
                    attributions,
                    request or {},
                )
                params_json = {**(request or {}), "mode": mode}
                if use_cache:
                    params_json["base_export"] = prev_state.get("export_id")
                conn.execute(
                    "insert into exports (id, run_id, origin, params, config_hash, compliance_version,"
                    " n_candidates, n_passed, n_blocked, path) values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                    (export_id, run_id, origin, json.dumps(params_json, default=str), cfg.config_hash,
                     cfg.compliance.version, counts["candidates"], counts["pass"], counts["blocked"],
                     str(_final(path))),
                )  # fmt: skip
                with conn.cursor().copy(
                    "copy export_items (export_id, business_id, status, blocks, warnings, row) from stdin"
                ) as cp:
                    for bid, res, rec in final:
                        audit.write(cp, bid, res.status, res.blocks, res.warnings,
                                    json.dumps(rec) if rec else None)  # fmt: skip
                    b2_pass.run(path, cp, audit)
                # Band 3 is audited like bands 1 and 2, so every call outcome records its band. The
                # audit row is compact (who was handed out, under which band): Band 3 runs to
                # millions of rows and the full record is in band3_no_signal.parquet.
                with conn.cursor().copy(
                    "copy export_items (export_id, business_id, status, blocks, warnings, row) from stdin"
                ) as cp3:

                    def write_b3(rows: list[dict[str, Any]]) -> None:
                        for r in rows:
                            mini = {k: r[k] for k in BAND3_AUDIT_FIELDS}
                            audit.write(cp3, r["business_id"], "band3", [], [], json.dumps(mini))

                    b3c = b3.finish(path / BAND3_FILE, b3_dups, b3_locs, fresh, write_b3)
                    if use_cache:
                        counts["audit_removed"] = audit.removed(cp3)
                counts.update(b3c)
                counts["multi_location_leads"] += b3c["band3_multi_location"]
                counts["audit_rows"] = audit.written
                if store_status:
                    counts["status_written"] = _store_status(
                        conn, got.gate, dup_of, set(prev_state.get("dups", [])), cands, use_cache
                    )
                (path / "manifest.json").write_text(
                    json.dumps({**json.loads((path / "manifest.json").read_text()),
                                "counts": dict(counts), "mode": mode,
                                "base_export": params_json.get("base_export")},
                               indent=2, default=str), encoding="utf-8",
                )  # fmt: skip
                # Complete: give the folder its real name (until now a crash left only a
                # hidden .partial-* folder, which nothing reads and prune removes).
                path = path.rename(_final(path))
        if keep_cache and path is not None:
            state = {"config_hash": cfg.config_hash, "export_id": export_id, "as_of": as_of,
                     "dups": sorted(dup_of), "cache_version": CACHE_VERSION}  # fmt: skip
            cache.save(state, cands, b2.tmp, b3.tmp, audit.now)
    b3.discard()
    b2.discard()
    counts.update({f"warning:{k}": v for k, v in warned.items()})
    return ExportResult(export_id, dict(counts), dict(blocked_by), path, records)


def _store_status(
    conn: psycopg.Connection[Any],
    gate: dict[str, tuple[str, tuple[str, ...]]],
    dup_of: dict[str, Any],
    prev_dups: set[str],
    cands: list[_Cand],
    incremental: bool,
) -> int:
    """Browsing status for the re-gated rows (and, incrementally, rows whose duplicate status
    flipped), like `compliance check`. Only rows whose stored value differs are written."""
    rows = dict(gate)
    if incremental:
        by_bid = {c.bid: c for c in cands}
        for bid in (set(dup_of) ^ prev_dups) - set(rows):
            c = by_bid.get(bid)
            if c is not None:
                rows[bid] = (c.status, c.blocks)
    conn.execute(
        "create temp table stage_status (business_id uuid, status text, blocks text[])"
        " on commit drop"
    )
    with conn.cursor().copy("copy stage_status (business_id, status, blocks) from stdin") as cp:
        for bid, (status, blocks) in rows.items():
            if bid in dup_of:
                status, blocks = "blocked", (*blocks, DUPLICATE_BLOCK)
            cp.write_row([bid, status, list(blocks)])
    conn.execute("analyze stage_status")
    return conn.execute(
        "update businesses b set compliance_status = g.status, compliance_blocks = g.blocks,"
        " compliance_checked_at = now() from stage_status g where g.business_id = b.id"
        " and (b.compliance_status is distinct from g.status"
        "      or b.compliance_blocks is distinct from g.blocks)"
    ).rowcount


_BAND3_SPOOL_SCHEMA = pa.schema(
    [*SCHEMA, pa.field("_keys", pa.list_(pa.int64())), pa.field("_domain", pa.string()),
     pa.field("_postcode", pa.string()), pa.field("_address", pa.string()),
     pa.field("_hf", pa.bool_()), pa.field("_datasets", pa.list_(pa.string()))]
)  # fmt: skip
_SPOOL_ONLY = ("_keys", "_domain", "_postcode", "_address", "_hf", "_datasets")
BAND3_AUDIT_FIELDS = (
    "business_id", "name", "category", "country", "state", "city", "phone_e164", "phone_status",
    "score", "tier", "compliance_status", "dial_band", "band", "niche_value", "walk_in", "locations",
)  # fmt: skip


def _loc(r: dict[str, Any]) -> dict[str, Any]:
    return {"city": r["city"], "state": r["state"], "postcode": r["_postcode"],
            "address": r["_address"], "phone_e164": r["phone_e164"]}  # fmt: skip


class _Band3Spool:
    """Band 3 rows go to a temporary Parquet file as they stream past (in score order), so a
    multi-million-row band never sits in memory; `finish` dedupes and suppresses them into the
    export folder."""

    schema: pa.Schema = _BAND3_SPOOL_SCHEMA

    def __init__(self, tmp: Path) -> None:
        self.tmp = tmp
        self.buf: list[dict[str, Any]] = []
        self.writer: pq.ParquetWriter | None = None

    def add(self, rec: dict[str, Any]) -> None:
        self.buf.append(rec)
        if len(self.buf) >= 20_000:
            self._flush()

    def _flush(self) -> None:
        if not self.buf:
            return
        if self.writer is None:
            self.writer = pq.ParquetWriter(self.tmp, self.schema)
        self.writer.write_table(pa.Table.from_pylist(self.buf, schema=self.schema))
        self.buf = []

    def _batches(self) -> Iterator[list[dict[str, Any]]]:
        self._flush()
        if self.writer is not None:
            self.writer.close()
            self.writer = None
        if self.tmp.exists():
            for batch in pq.ParquetFile(self.tmp).iter_batches(batch_size=20_000):
                yield batch.to_pylist()

    def resolve(self, owner: dict[str, str]) -> tuple[set[str], dict[str, list[dict[str, Any]]]]:
        """Pass 1, in score order. `owner`: list key -> kept business id (bands 1 and 2). Returns
        the duplicate Band 3 ids and, per kept business (any band), its duplicates' locations."""
        dups: set[str] = set()
        locs: dict[str, list[dict[str, Any]]] = {}
        for rows in self._batches():
            for r in rows:
                keys = r["_keys"] or []
                hit = next((owner[k] for k in keys if k in owner), None)
                if hit is not None:
                    dups.add(r["business_id"])
                    locs.setdefault(hit, []).append(_loc(r))
                    continue
                for k in keys:
                    owner[k] = r["business_id"]
        return dups, locs

    def finish(
        self,
        out: Path,
        dups: set[str],
        locs: dict[str, list[dict[str, Any]]],
        suppression: dict[str, set[str]],
        audit: Callable[[list[dict[str, Any]]], None],
    ) -> Counter[str]:
        """Pass 2: write the kept Band 3 rows (with their other locations), minus suppression."""
        counts: Counter[str] = Counter({"band3": 0, "band3_multi_location": 0})
        with pq.ParquetWriter(out, SCHEMA) as w:
            for rows in self._batches():
                keep: list[dict[str, Any]] = []
                for r in rows:
                    if r["business_id"] in dups:
                        continue
                    if r["business_id"] in locs:
                        merge_locations(r, _loc(r), locs[r["business_id"]])
                        counts["band3_multi_location"] += 1
                    probe = GateInput(
                        business_id=r["business_id"], country=r["country"], tier=r["tier"],
                        dead_reason=None, phone_e164=r["phone_e164"],
                        phone_status=r["phone_status"], phone_flags=(), line_type=None,
                        business_flags=(), source=r["source"], licenses=(), n_reasons=0,
                        domain=r["_domain"], email=r["email"], suppression=suppression,
                    )  # fmt: skip
                    if suppression_hits(probe):
                        counts["band3_suppressed"] += 1
                        continue
                    for k in _SPOOL_ONLY:
                        r.pop(k)
                    keep.append(r)
                counts["band3"] += len(keep)
                w.write_table(pa.Table.from_pylist(keep, schema=SCHEMA))
                audit(keep)
        return counts

    def close(self) -> None:
        self._flush()
        if self.writer is not None:
            self.writer.close()
            self.writer = None

    def discard(self) -> None:
        if self.writer is not None:
            self.writer.close()
            self.writer = None
        self.tmp.unlink(missing_ok=True)


_BAND2_SPOOL_SCHEMA = pa.schema(
    [*SCHEMA, pa.field("_hf", pa.bool_()), pa.field("_total", pa.float64())]
)


class _Band2Spool(_Band3Spool):
    """Band 2 records, spooled in the stream's order (the cands' order), with the sort keys."""

    schema = _BAND2_SPOOL_SCHEMA


@dataclass
class _Band2Pass:
    """Write-time pass over the spooled Band 2 records: drop list duplicates, add locations, drop
    suppressed rows, then write Parquet + CSV + audit rows one batch at a time."""

    spool: _Band2Spool
    dup_of: dict[str, str]
    locs: dict[str, dict[str, Any]]  # add_locations result per kept Band 2 lead (may be empty)
    b3_locs: dict[str, list[dict[str, Any]]]  # Band 3 duplicates' locations per Band 2 lead
    members: dict[str, Member]
    suppression: dict[str, set[str]]
    counts: Counter[str]

    def _kept(self) -> Iterator[list[dict[str, Any]]]:
        for rows in self.spool._batches():
            keep: list[dict[str, Any]] = []
            for r in rows:
                bid = r["business_id"]
                if bid in self.dup_of:
                    continue
                del r["_hf"], r["_total"]
                if self.locs.get(bid):
                    r.update(self.locs[bid])
                if bid in self.b3_locs:
                    merge_locations(r, self.members[bid].location, self.b3_locs[bid])
                probe = GateInput(
                    business_id=bid, country=r["country"], tier=r["tier"], dead_reason=None,
                    phone_e164=r["phone_e164"], phone_status=r["phone_status"], phone_flags=(),
                    line_type=None, business_flags=(), source=r["source"], licenses=(),
                    n_reasons=0, email=r["email"], suppression=self.suppression,
                )  # fmt: skip
                if suppression_hits(probe):
                    continue
                keep.append(r)
            yield keep

    def run(self, path: Path | None = None, cp: Any = None, audit: _Audit | None = None) -> None:
        n = multi = 0
        if path is None:
            for keep in self._kept():
                n += len(keep)
                multi += sum(1 for r in keep if r["locations"] > 1)
        elif audit is not None:
            with (
                pq.ParquetWriter(path / BAND2_FILES[0], SCHEMA) as w,
                (path / BAND2_FILES[1]).open("w", encoding="utf-8", newline="") as f,
            ):
                cw = _csv_writer(f)
                for keep in self._kept():
                    n += len(keep)
                    multi += sum(1 for r in keep if r["locations"] > 1)
                    w.write_table(pa.Table.from_pylist(keep, schema=SCHEMA))
                    for r in keep:
                        cw.writerow(_csv_row(r))
                        audit.write(cp, r["business_id"], "band2", [], [], json.dumps(r))
        self.counts["band2"] = n
        self.counts["multi_location_leads"] += multi


PARTIAL = ".partial-"  # an export folder being written; renamed when the export commits


def _final(path: Path) -> Path:
    return path.with_name(path.name.removeprefix(PARTIAL))


def _write_files(
    out_root: Path,
    export_id: str,
    records: list[dict[str, Any]],
    cfg: AppConfig,
    counts: Counter[str],
    blocked_by: Counter[str],
    warned: Counter[str],
    attributions: set[str],
    request: dict[str, Any],
) -> Path:
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    out = out_root / f"{PARTIAL}{stamp}-{export_id[:8]}"
    out.mkdir(parents=True, exist_ok=False)
    pq.write_table(pa.Table.from_pylist(records, schema=SCHEMA), out / "leads.parquet")
    write_csv(records, out / "leads.csv")
    manifest = {
        "export_id": export_id,
        "created_at": datetime.now(UTC).isoformat(),
        "contract": list(CONTRACT_FIELDS),
        "counts": dict(counts),
        "blocked_by": dict(blocked_by),
        "request": request,
        "config_hash": cfg.config_hash,
        "compliance_version": cfg.compliance.version,
        "calling_mode": cfg.compliance.calling_mode,
        "warnings_on_passed_rows": dict(warned),
        "needs_counsel": cfg.compliance.needs_counsel,
        "attribution": (
            f"Overture Maps Foundation (overturemaps.org), release {cfg.global_.overture_release}."
            f" Contributing datasets: {', '.join(sorted(attributions)) or 'n/a'}."
            " Per-record licenses are in the `license` column."
        ),
    }
    (out / "manifest.json").write_text(
        json.dumps(manifest, indent=2, default=str), encoding="utf-8"
    )
    return out


def prune_exports(url: str, keep: int) -> dict[str, int]:
    """Drop data files of CLI exports older than the newest `keep`, and their audit rows once a
    newer full export exists (an incremental export audits only what changed, so the rows before
    it still say what each business was handed out as). Explorer exports (a person downloaded
    them) are never pruned; header rows and manifest.json always stay."""
    with psycopg.connect(url, row_factory=tuple_row) as conn:
        old = conn.execute(
            "select id, path from exports where origin = 'cli' and pruned_at is null"
            " and not protected and id not in"
            " (select id from exports where origin = 'cli' order by created_at desc limit %s)",
            (max(keep, 1),),
        ).fetchall()
        files = 0
        items = conn.execute(
            "delete from export_items where export_id in (select id from exports where"
            " origin = 'cli' and not protected and created_at < (select max(created_at)"
            " from exports where origin = 'cli' and params->>'mode' is distinct from 'incremental'))"
        ).rowcount
        for export_id, path in old:
            for name in (
                "leads.parquet",
                "leads.csv",
                *BAND2_FILES,
                BAND3_FILE,
                "emails.csv.gz",
            ):
                f = Path(path) / name if path else None
                if f and f.exists():
                    f.unlink()
                    files += 1
            conn.execute("update exports set pruned_at = now() where id = %s", (export_id,))
    # Band 3 spool files and export folders left behind by an export that failed half-way.
    for root in {Path(path).parent for _, path in old if path}:
        for pattern in (".band3-*.parquet", ".band2-*.parquet", ".changed-*.parquet"):
            for spool in root.glob(pattern):
                spool.unlink(missing_ok=True)
        for partial in root.glob(f"{PARTIAL}*"):
            if partial.stat().st_mtime < datetime.now(UTC).timestamp() - 86_400:
                shutil.rmtree(partial, ignore_errors=True)
    return {"exports": len(old), "items": items, "files": files}


def newest_cli_export(data_dir: Path) -> Path | None:
    """The newest complete export folder with all three band files."""
    root = data_dir / "exports"
    done = sorted(
        d for d in root.glob("2*")
        if d.is_dir() and (d / "leads.parquet").exists() and (d / BAND3_FILE).exists()
    )  # fmt: skip
    return done[-1] if done else None


# ---------------------------------------------------------------- merge

MERGE_FIELDS: tuple[str, ...] = (*CONTRACT_FIELDS, "niche_batch", "subcategory")
MERGE_SCHEMA = pa.schema(
    [*SCHEMA, pa.field("niche_batch", pa.string()), pa.field("subcategory", pa.string())]
)
BASE_BATCH = "core-7"


@dataclass
class MergeResult:
    export_id: str
    path: Path
    counts: dict[str, int]


def merge_export(
    url: str, cfg: AppConfig, *, base: Path, batch: str, out_root: Path, run_id: str | None = None
) -> MergeResult:
    """One file in the export contract (+ `niche_batch`, `subcategory`): the base export's rows
    exactly as exported, plus the batch's gated rows. Batch rows are `pending` (never `pass`)
    while the batch is in compliance `pending_batches`. Suppression is re-read at write time and
    always wins, for base rows too."""
    base_manifest = json.loads((base / "manifest.json").read_text())
    base_rows = pq.read_table(base / "leads.parquet").to_pylist()
    if any(r["compliance_status"] != "pass" for r in base_rows):
        raise ValueError("base export holds rows that are not 'pass'")
    tiers = tiers_at_or_above(cfg.compliance.export.min_tier)
    counts: Counter[str] = Counter()
    blocked_by: Counter[str] = Counter()
    batch_items: list[tuple[str, GateResult, dict[str, Any] | None]] = []
    attributions: set[str] = set()
    with psycopg.connect(url) as rconn, psycopg.connect(url) as conn:
        supp = load_suppression(conn)
        cur = _stream(
            rconn,
            sql.SQL("b.niche_batch = %s and s.tier = any(%s)"),
            [batch, tiers],
            " order by s.total desc, b.id",
        )
        for row in cur:
            res = evaluate(gate_input(row, supp), cfg.compliance)
            rec = None
            if res.status in ("pass", "pending"):
                rec = {**contract_record(row, cfg), "compliance_status": res.status,
                       "niche_batch": batch, "subcategory": row["subcategory"]}  # fmt: skip
                attributions.update(row["source_datasets"] or ())
            for b in res.blocks:
                blocked_by[b] += 1
            counts[f"batch_{res.status}"] += 1
            batch_items.append((str(row["id"]), res, rec))
        cur.close()

        export_id = str(uuid.uuid4())
        with conn.transaction():
            fresh = load_suppression(conn)

            def suppressed(r: dict[str, Any]) -> bool:
                return bool(suppression_hits(GateInput(
                    business_id=r["business_id"], country=r["country"], tier=r["tier"],
                    dead_reason=None, phone_e164=r["phone_e164"], phone_status=r["phone_status"],
                    phone_flags=(), line_type=r["line_type"], business_flags=(), source=r["source"],
                    licenses=(), n_reasons=0, domain=None, email=r["email"], suppression=fresh,
                )))  # fmt: skip

            records: list[dict[str, Any]] = []
            for r in base_rows:
                if suppressed(r):
                    counts["base_dropped_suppressed"] += 1
                    continue
                band = r.get("dial_band") or dial_band(x["signal"] for x in r["why_reasons"])
                records.append(
                    {**r, "niche_batch": BASE_BATCH, "subcategory": None, "dial_band": band}
                )
                counts["base_rows"] += 1
            final: list[tuple[str, GateResult, dict[str, Any] | None]] = []
            for bid, res, rec in batch_items:
                if rec is not None and suppressed(rec):
                    res, rec = GateResult("blocked", ("suppressed",), res.warnings), None
                    counts["batch_dropped_suppressed"] += 1
                if rec is not None:
                    records.append(rec)
                    counts["batch_rows"] += 1
                final.append((bid, res, rec))
            counts["total_rows"] = len(records)

            stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
            out = out_root / f"{stamp}-{export_id[:8]}"
            out.mkdir(parents=True, exist_ok=False)
            pq.write_table(
                pa.Table.from_pylist(records, schema=MERGE_SCHEMA), out / "leads.parquet"
            )
            buf = io.StringIO()
            w = csv.DictWriter(buf, fieldnames=list(MERGE_FIELDS), lineterminator="\n")
            w.writeheader()
            for r in records:
                w.writerow(
                    {
                        k: json.dumps(r.get(k)) if k in JSON_FIELDS else r.get(k)
                        for k in MERGE_FIELDS
                    }
                )
            (out / "leads.csv").write_text(buf.getvalue(), encoding="utf-8")
            manifest = {
                "export_id": export_id,
                "created_at": datetime.now(UTC).isoformat(),
                "kind": "merge",
                "base_export_id": base_manifest["export_id"],
                "batch": batch,
                "contract": list(MERGE_FIELDS),
                "counts": dict(counts),
                "blocked_by": dict(blocked_by),
                "config_hash": cfg.config_hash,
                "compliance_version": cfg.compliance.version,
                "calling_mode": cfg.compliance.calling_mode,
                "pending_means": "passed every current gate check; DNC, line type and country rules"
                " not checked yet for this batch. Not cleared for calling.",
                "needs_counsel": cfg.compliance.needs_counsel,
                "attribution": base_manifest["attribution"]
                + (
                    f" Batch {batch} datasets: {', '.join(sorted(attributions))}."
                    if attributions
                    else ""
                ),
            }
            (out / "manifest.json").write_text(json.dumps(manifest, indent=2, default=str))
            conn.execute(
                "insert into exports (id, run_id, origin, params, config_hash, compliance_version,"
                " n_candidates, n_passed, n_blocked, path, protected)"
                " values (%s,%s,'cli',%s,%s,%s,%s,%s,%s,%s,true)",
                (export_id, run_id, json.dumps({"merge": True, "base": base_manifest["export_id"],
                 "batch": batch}), cfg.config_hash, cfg.compliance.version, len(batch_items),
                 counts["base_rows"], counts["batch_blocked"], str(out)),
            )  # fmt: skip
            conn.execute(
                "update exports set protected = true where id = %s", (base_manifest["export_id"],)
            )
            with conn.cursor().copy(
                "copy export_items (export_id, business_id, status, blocks, warnings, row) from stdin"
            ) as cp:
                for bid, res, rec in final:
                    cp.write_row([export_id, bid, res.status, list(res.blocks), list(res.warnings),
                                  json.dumps(rec) if rec else None])  # fmt: skip
    return MergeResult(export_id, out, dict(counts))
