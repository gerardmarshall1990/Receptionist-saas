"""Stage 5: compliance gate (pure), openers, export contract, and the export against Postgres."""

from __future__ import annotations

import csv
import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import psycopg
import pyarrow.parquet as pq
import pytest
from psycopg import sql

from leads_engine import db
from leads_engine.compliance.export import (
    CONTRACT_FIELDS,
    SCHEMA,
    best_call_window,
    check_all,
    run_export,
)
from leads_engine.compliance.gate import GateInput, evaluate
from leads_engine.compliance.openers import display_name, pick_opener
from leads_engine.compliance_commands import add_suppressions, normalize_match
from leads_engine.config_loader import AppConfig, load_config
from leads_engine.universe.build import build
from leads_engine.universe.load import load
from tests.conftest import REAL_CONFIG, Mutator, needs_db
from tests.test_build import raw

CFG = load_config(REAL_CONFIG)
GOOD = GateInput(
    business_id="b1",
    country="US",
    tier="A",
    dead_reason=None,
    phone_e164="+15125550123",
    phone_status="likely",
    phone_flags=(),
    line_type=None,
    business_flags=("multiple_locations",),
    source="overture",
    licenses=("CDLA-Permissive-2.0",),
    n_reasons=3,
    domain="joesplumbing.com",
    email="office@joesplumbing.com",
    email_origin="business_site",
    reason_signals=("leave_message_text",),
)


def ai_voice(cfg: AppConfig) -> AppConfig:
    return cfg.model_copy(
        update={"compliance": cfg.compliance.model_copy(update={"calling_mode": "ai_voice"})}
    )


# ------------------------------------------------------------------ gate


def test_clean_record_passes_with_honest_warnings() -> None:
    r = evaluate(GOOD, CFG.compliance)
    assert r.status == "pass"
    assert r.blocks == ()
    assert set(r.warnings) == {"line_type_unknown", "dnc_unchecked"}


@pytest.mark.parametrize(
    ("change", "block"),
    [
        ({"suppression": {"business_id": {"b1"}}}, "suppressed:business_id"),
        ({"suppression": {"phone_e164": {"+15125550123"}}}, "suppressed:phone_e164"),
        ({"suppression": {"email": {"office@joesplumbing.com"}}}, "suppressed:email"),
        ({"suppression": {"domain": {"joesplumbing.com"}}}, "suppressed:domain"),
        ({"country": "GB"}, "country_not_enabled:GB"),
        (
            {"dead_reason": "disqualified: uses_answering_service"},
            "dead:disqualified: uses_answering_service",
        ),
        ({"tier": "C"}, "tier_below_B"),
        ({"n_reasons": 0}, "no_evidence_reasons"),
        ({"phone_e164": None, "phone_status": "none"}, "no_phone"),
        ({"phone_status": "unverified"}, "phone_status_below_likely"),
        ({"phone_flags": ("toll_free",)}, "phone_flag:toll_free"),
        ({"phone_flags": ("foreign:MX",)}, "phone_flag:foreign:MX"),
        ({"business_flags": ("shared_phone",)}, "business_flag:shared_phone"),
        ({"business_flags": ("phone_not_on_site",)}, "business_flag:phone_not_on_site"),
        ({"email_origin": "source_listed"}, "email_not_from_own_site"),
        ({"source": "scraped_maps"}, "source_not_allowed:scraped_maps"),
        ({"licenses": ()}, "no_license"),
        ({"licenses": ("proprietary",)}, "license_not_allowed:proprietary"),
    ],
)
def test_every_violation_is_blocked(change: dict[str, Any], block: str) -> None:
    r = evaluate(replace(GOOD, **change), CFG.compliance)
    assert r.status == "blocked"
    assert block in r.blocks


def test_suppression_email_match_ignores_case() -> None:
    inp = replace(
        GOOD, email="Office@JoesPlumbing.com", suppression={"email": {"office@joesplumbing.com"}}
    )
    assert "suppressed:email" in evaluate(inp, CFG.compliance).blocks


def test_ai_voice_mode_blocks_unknown_and_mobile_lines() -> None:
    cfg = ai_voice(CFG).compliance
    assert "line_type_not_cleared_for_ai_voice" in evaluate(GOOD, cfg).blocks
    assert (
        "line_type_not_cleared_for_ai_voice"
        in evaluate(replace(GOOD, line_type="mobile"), cfg).blocks
    )
    assert evaluate(replace(GOOD, line_type="landline"), cfg).status == "pass"


def test_dnc_requirement_blocks_until_checked(config_copy: Path, mutate: Mutator) -> None:
    mutate("compliance.yaml", lambda d: d["countries"]["US"].update(require_dnc_check=True))
    cfg = load_config(config_copy).compliance
    assert "dnc_unchecked" in evaluate(GOOD, cfg).blocks
    assert evaluate(replace(GOOD, dnc_checked=True), cfg).status == "pass"


def test_compliance_config_refuses_countries_not_enabled_globally(
    config_copy: Path, mutate: Mutator
) -> None:
    mutate("compliance.yaml", lambda d: d["countries"]["GB"].update(enabled=True))
    with pytest.raises(ValueError, match="compliance enables countries"):
        load_config(config_copy)


# ------------------------------------------------------------------ openers


def test_display_name_trims_legal_suffix_and_shouting() -> None:
    assert display_name("ACME PLUMBING, LLC") == "Acme Plumbing"
    assert (
        display_name("Coziahr Heating & Air Conditioning, Inc.")
        == "Coziahr Heating & Air Conditioning"
    )
    assert display_name("Inc.") == "Inc."  # never empties a name


def test_opener_uses_strongest_stored_signal() -> None:
    cat = CFG.categories["plumbing"]
    w = CFG.scoring.signal_weights
    text, tid = pick_opener(
        cat, ["emergency_247_claim", "leave_message_text"], w, "JOE'S PLUMBING LLC", "Austin"
    ) or ("", "")
    assert tid == "leave_a_message"  # weight 10 beats 2
    text, tid = pick_opener(cat, ["emergency_247_claim"], w, "Joe's Plumbing LLC", None) or ("", "")
    assert text.startswith("I saw Joe's Plumbing offers emergency service")


def test_no_genuine_reason_means_no_opener() -> None:
    w = CFG.scoring.signal_weights
    assert pick_opener(CFG.categories["plumbing"], ["no_chat_widget"], w, "Joe", None) is None
    # dental's limited-hours template needs {evidence}: skipped, never paraphrased.
    assert (
        pick_opener(CFG.categories["dental"], ["limited_hours_text"], w, "Smile Co", None) is None
    )
    assert pick_opener(None, ["leave_message_text"], w, "Joe", None) is None


def test_best_call_window_text() -> None:
    assert (
        best_call_window(CFG.categories["plumbing"], "America/Chicago")
        == "Mon-Fri 08:00-09:00, 16:00-18:00 (America/Chicago)"
    )
    assert best_call_window(CFG.categories["plumbing"], None) is None


def test_contract_matches_spec_section_10() -> None:
    assert CONTRACT_FIELDS == (
        "business_id", "name", "category", "country", "state", "city", "tz", "phone_e164",
        "phone_status", "line_type", "email", "email_status", "website", "owner_name", "score",
        "tier", "why_reasons", "opener", "best_call_window", "source", "license", "crawled_at",
        "verified_at", "compliance_status", "dial_band", "locations", "other_locations",
        "band", "niche_value", "signals", "walk_in",
    )  # fmt: skip
    assert SCHEMA.names == list(CONTRACT_FIELDS)


def test_suppression_values_are_normalised() -> None:
    assert normalize_match("phone_e164", "(512) 555-0123") == "+15125550123"
    assert normalize_match("email", " Office@Joes.com ") == "office@joes.com"
    assert normalize_match("domain", "https://www.Joes.com/contact") == "joes.com"
    with pytest.raises(ValueError, match="not a valid phone"):
        normalize_match("phone_e164", "not a phone")


# ------------------------------------------------------------------ export (Postgres)


def _seed(url: str, tmp: Path) -> dict[str, str]:
    db.migrate(url)
    rows = [
        raw("p1", "Alpha Plumbing LLC", websites=["alphaplumbing.com"], region="US-TX", city="Austin",
            postcode="78701", phones=["+15124780101"]),
        raw("p2", "Bravo Plumbing", websites=["bravoplumbing.com"], region="US-TX", city="Dallas",
            postcode="75201", lat=32.78, lng=-96.8, phones=["+12147480102"]),
        raw("p3", "Charlie Plumbing", websites=["charlieplumbing.com"], region="US-FL", city="Tampa",
            postcode="33601", lat=27.95, lng=-82.46, phones=["+18132230103"]),
        raw("p4", "Delta Plumbing", websites=["deltaplumbing.com"], region="US-FL", city="Miami",
            postcode="33101", lat=25.76, lng=-80.19, phones=["+13053740104"]),
    ]  # fmt: skip
    out = tmp / "built.parquet"
    build(tmp / "x", CFG, ["plumbing"], "2026-11-18.0", out, "seed", rows_in=rows)
    load(url, out, "all")
    with psycopg.connect(url, autocommit=True) as c:
        ids = {r[0]: str(r[1]) for r in c.execute("select name, id from businesses")}
        # p1, p2, p4: phone confirmed on their site; p3: listed only.
        c.execute(
            "update phones set status = 'likely' where business_id <> %s",
            (ids["Charlie Plumbing"],),
        )
        c.execute(
            "update businesses b set phone_status = p.status from phones p where p.business_id = b.id"
        )
        for name, tier, total in (("Alpha Plumbing LLC", "A", 80), ("Bravo Plumbing", "B", 65),
                                  ("Charlie Plumbing", "A", 75), ("Delta Plumbing", "C", 50)):  # fmt: skip
            c.execute(
                "insert into scores (business_id, pain, value, reachability, fit, total, tier, components,"
                " model_version) values (%s, 50, 50, 50, 50, %s, %s, '[]', 'test')",
                (ids[name], total, tier),
            )
            c.execute(
                "insert into reasons (business_id, signal, dimension, evidence, source_url, weight, stage)"
                " values (%s, 'leave_message_text', 'pain', 'Please leave a message after the tone',"
                " %s, 10, 'stage2')",
                (ids[name], "https://example.test/contact"),
            )
        c.execute(
            "insert into emails (business_id, email, origin, source_url, syntax_ok, is_role_based,"
            " is_freemail, domain_matches_site) values (%s, 'office@alphaplumbing.com', 'business_site',"
            " 'https://alphaplumbing.com/contact', true, true, false, true)",
            (ids["Alpha Plumbing LLC"],),
        )
    return ids


def _export(url: str, tmp: Path, **kw: Any) -> Any:
    return run_export(
        url, CFG, where=sql.SQL("true"), params=[], origin="cli", out_root=tmp / "exports", **kw
    )


@pytest.mark.db
@needs_db
def test_export_writes_only_passing_records(fresh_db: str, tmp_path: Path) -> None:
    ids = _seed(fresh_db, tmp_path)
    res = _export(fresh_db, tmp_path)
    # Max database (2026-12-21): nothing is dropped for a low tier or a phone that is only listed.
    # Charlie (pain, but its phone isn't on its site) and Delta (pain, tier C) are Band 2.
    assert res.counts["candidates"] == 2
    assert res.counts["pass"] == 2
    assert res.counts["band2"] == 2
    assert res.blocked_by == {}
    names = {r["name"] for r in res.records}
    assert names == {"Alpha Plumbing LLC", "Bravo Plumbing"}

    alpha = next(r for r in res.records if r["name"] == "Alpha Plumbing LLC")
    assert alpha["email"] == "office@alphaplumbing.com"
    assert alpha["why_reasons"][0]["evidence"] == "Please leave a message after the tone"
    assert alpha["opener"].startswith("Your site asks callers to leave a message")
    assert alpha["line_type"] == "unknown"
    assert alpha["compliance_status"] == "pass"
    assert alpha["owner_name"] is None

    files = {p.name for p in res.path.iterdir()}
    assert files == {
        "leads.parquet",
        "leads.csv",
        "manifest.json",
        "band2_weak_signals.parquet",
        "band2_weak_signals.csv",
        "band3_no_signal.parquet",
    }
    b2 = {r["name"]: r for r in pq.read_table(res.path / "band2_weak_signals.parquet").to_pylist()}
    assert set(b2) == {"Charlie Plumbing", "Delta Plumbing"}
    assert b2["Charlie Plumbing"]["phone_status"] == "listed"
    assert (b2["Delta Plumbing"]["band"], b2["Delta Plumbing"]["dial_band"]) == ("2", "2")
    assert b2["Delta Plumbing"]["signals"] == ["leave_message_text"]
    assert alpha["band"] == "1"
    assert alpha["niche_value"] == round(100 * CFG.categories["plumbing"].value_weight)
    assert alpha["walk_in"] is False
    table = pq.read_table(res.path / "leads.parquet")
    assert table.schema.names == list(CONTRACT_FIELDS)
    assert set(table.column("business_id").to_pylist()) == {
        ids["Alpha Plumbing LLC"],
        ids["Bravo Plumbing"],
    }
    with (res.path / "leads.csv").open() as fh:
        rows = list(csv.DictReader(fh))
    assert [*rows[0]] == list(CONTRACT_FIELDS)
    assert json.loads(rows[0]["why_reasons"])[0]["signal"] == "leave_message_text"
    manifest = json.loads((res.path / "manifest.json").read_text())
    assert manifest["counts"]["pass"] == 2
    assert manifest["attribution"]

    with psycopg.connect(fresh_db) as c:
        items: dict[str, str] = dict(
            c.execute("select business_id::text, status from export_items").fetchall()
        )
        assert items[ids["Charlie Plumbing"]] == "band2"
        assert c.execute("select n_passed from exports").fetchone() == (2,)
        # Audit rows hold exactly what was exported.
        row = c.execute(
            "select row from export_items where business_id = %s", (ids["Alpha Plumbing LLC"],)
        ).fetchone()
        assert row is not None
        assert row[0]["phone_e164"] == alpha["phone_e164"]


@pytest.mark.db
@needs_db
def test_suppression_always_wins(fresh_db: str, tmp_path: Path) -> None:
    ids = _seed(fresh_db, tmp_path)
    check_all(fresh_db, CFG)
    with psycopg.connect(fresh_db) as c:
        assert c.execute(
            "select compliance_status from businesses where id = %s", (ids["Bravo Plumbing"],)
        ).fetchone() == ("pass",)
    # Suppressed after scoring and after the stored check: blocked in browsing and export.
    add_suppressions(fresh_db, [("phone_e164", "(214) 748-0102", "asked not to be called")], "test")
    add_suppressions(fresh_db, [("domain", "www.alphaplumbing.com", "opt-out")], "test")
    with psycopg.connect(fresh_db) as c:
        assert c.execute(
            "select compliance_status from businesses where id = %s", (ids["Bravo Plumbing"],)
        ).fetchone() == ("blocked",)
    res = _export(fresh_db, tmp_path)
    assert res.counts.get("pass", 0) == 0
    assert res.blocked_by["suppressed:phone_e164"] == 1
    assert res.blocked_by["suppressed:domain"] == 1
    assert pq.read_table(res.path / "leads.parquet").num_rows == 0


@pytest.mark.db
@needs_db
def test_export_is_repeatable_and_dry_run_writes_nothing(fresh_db: str, tmp_path: Path) -> None:
    _seed(fresh_db, tmp_path)
    dry = _export(fresh_db, tmp_path, dry_run=True)
    assert dry.path is None
    with psycopg.connect(fresh_db) as c:
        assert c.execute("select count(*) from exports").fetchone() == (0,)
    a = _export(fresh_db, tmp_path)
    b = _export(fresh_db, tmp_path)
    assert a.export_id != b.export_id
    strip = [{k: v for k, v in r.items()} for r in a.records]
    assert strip == b.records == dry.records


def test_no_opener_when_listing_name_is_not_on_the_site() -> None:
    from leads_engine.compliance.export import contract_record

    row: dict[str, Any] = {
        "id": "b1", "name": "Dennis D. Camp P.A.", "category": "law_small", "country": "US", "state": "FL",
        "city": "Ocala", "tz": "America/New_York", "e164": "+13523511234", "phone_status": "likely",
        "line_type": None, "email": None, "email_status": "none", "website": "https://x.test",
        "total": 72, "tier": "A", "licenses": ["CDLA-Permissive-2.0"], "source": "overture",
        "crawled_at": None, "verified_at": None, "flags": [],
        "reasons": [{"signal": "leave_message_text", "evidence": "after hours voicemail", "source_url": "https://x.test"}],
    }  # fmt: skip
    assert contract_record(row, CFG)["opener"]
    row["flags"] = ["name_not_on_site"]
    assert contract_record(row, CFG)["opener"] is None


@pytest.mark.db
@needs_db
def test_prune_keeps_headers_manifests_and_newest(fresh_db: str, tmp_path: Path) -> None:
    from leads_engine.compliance.export import prune_exports

    _seed(fresh_db, tmp_path)
    runs = [_export(fresh_db, tmp_path) for _ in range(3)]
    assert prune_exports(fresh_db, keep=1)["exports"] == 2
    with psycopg.connect(fresh_db) as c:
        left = c.execute("select export_id, count(*) from export_items group by 1").fetchall()
        assert [str(r[0]) for r in left] == [runs[-1].export_id]
        assert c.execute("select count(*) from exports where pruned_at is not null").fetchone() == (
            2,
        )
        assert c.execute("select count(*) from exports").fetchone() == (3,)
    for r in runs[:2]:
        assert (r.path / "manifest.json").exists()
        assert not (r.path / "leads.parquet").exists()
    assert (runs[-1].path / "leads.parquet").exists()
    assert prune_exports(fresh_db, keep=1)["exports"] == 0  # idempotent


# ------------------------------------------------------------- list-level dedupe (2026-12-21)

from leads_engine.compliance.dedupe import find_duplicates, list_keys, member  # noqa: E402


def _row(i: str, name: str, **kw: object) -> dict[str, object]:
    base: dict[str, object] = {"id": i, "name": name, "country": "US", "state": "FL", "city": "Longwood",
                               "postcode": "32750", "domain": None, "e164": None, "tier": "B",
                               "total": 60.0, "n_reasons": 1, "email": None}  # fmt: skip
    return {**base, **kw}


def test_dedupe_name_variants_same_postcode() -> None:
    a = _row("a", "J&M Roofing Services", e164="+14070000001")
    b = _row("b", "J & M Roofing Services Inc", e164="+14070000002", total=70.0)
    c = _row("c", "J and M Roofing Services, LLC.", e164="+14070000003")
    dup, kinds = find_duplicates([member(r, "pass") for r in (a, b, c)])
    assert dup == {"a": "b", "c": "b"}  # best score kept
    assert kinds["name_postcode"] == 2


def test_dedupe_phone_and_domain_rules() -> None:
    same_phone = [_row("a", "Acme Plumbing", e164="+15550001111"),
                  _row("b", "Acme Plumbing & Drain", e164="+15550001111", postcode="32751")]  # fmt: skip
    assert find_duplicates([member(r, "pass") for r in same_phone])[0] == {"b": "a"}
    same_site_city = [_row("a", "Acme Plumbing", domain="acme.com", postcode="32750"),
                      _row("b", "Acme Drain Co", domain="acme.com", postcode="32779")]  # fmt: skip
    assert find_duplicates([member(r, "pass") for r in same_site_city])[0] == {"b": "a"}
    # The reported pair: same site and name, different cities and phones.
    two_cities = [_row("a", "J & M Roofing Services Inc", domain="jandmroof.com", e164="+14079603931"),
                  _row("b", "J&M Roofing Services", domain="jandmroof.com", e164="+13862432367",
                       city="New Smyrna Beach", postcode="32168", total=65.0)]  # fmt: skip
    assert find_duplicates([member(r, "pass") for r in two_cities])[0] == {"a": "b"}


def test_dedupe_keeps_distinct_and_prefers_pass_over_band2() -> None:
    distinct = [_row("a", "Acme Plumbing", domain="acme.com"),
                _row("b", "Best Plumbing", domain="best.com", city="Orlando", postcode="32801")]  # fmt: skip
    assert find_duplicates([member(r, "pass") for r in distinct])[0] == {}
    # Generic names never link on name alone.
    assert not any(k[0] == "name_postcode" for k in list_keys(_row("a", "Dental Office")))
    a, b = _row("a", "Acme Plumbing", total=90.0), _row("b", "Acme Plumbing LLC", total=50.0)
    assert find_duplicates([member(a, "band2"), member(b, "pass")])[0] == {"a": "b"}


def test_multi_location_company_is_one_lead_with_its_locations() -> None:
    from leads_engine.compliance.dedupe import add_locations

    rows = [
        _row("a", "J & M Roofing Services Inc", domain="jandmroof.com", e164="+14079603931",
             address="1 Main St", total=80.0),
        _row("b", "J&M Roofing Services", domain="jandmroof.com", e164="+13862432367",
             city="New Smyrna Beach", postcode="32168", address="9 Beach Rd"),
        # Same place as the kept row, listed twice: not another location.
        _row("c", "J and M Roofing Services", domain="jandmroof.com", e164="+14070000000",
             address="1 Main St."),
    ]  # fmt: skip
    members = {str(r["id"]): member(r, "pass") for r in rows}
    dup, _ = find_duplicates(members.values())
    assert dup == {"b": "a", "c": "a"}
    kept: dict[str, dict[str, Any]] = {"a": {"locations": 1, "other_locations": []}}
    add_locations(kept, dup, members)
    assert kept["a"]["locations"] == 2
    assert [x["city"] for x in kept["a"]["other_locations"]] == ["New Smyrna Beach"]
    assert kept["a"]["other_locations"][0]["phone_e164"] == "+13862432367"


@pytest.mark.db
@needs_db
def test_band3_holds_no_signal_leads_once_and_hard_blocks_stay_out(
    fresh_db: str, tmp_path: Path
) -> None:
    ids = _seed(fresh_db, tmp_path)
    with psycopg.connect(fresh_db, autocommit=True) as c:
        # Delta: no signal found. Bravo's twin listing (same phone, no signal): a duplicate.
        c.execute("delete from reasons where business_id = %s", (ids["Delta Plumbing"],))
        c.execute(
            "update scores set tier = 'D', total = 20 where business_id = %s",
            (ids["Delta Plumbing"],),
        )
        # Charlie: dead (chain) -> a hard block, in no band.
        c.execute(
            "update scores set dead_reason = 'disqualified: is_chain' where business_id = %s",
            (ids["Charlie Plumbing"],),
        )
    res = _export(fresh_db, tmp_path)
    b3 = pq.read_table(res.path / "band3_no_signal.parquet").to_pylist()
    assert [r["name"] for r in b3] == ["Delta Plumbing"]
    d = b3[0]
    assert (d["band"], d["dial_band"], d["compliance_status"]) == ("3", "3", "band3_no_signal")
    assert d["signals"] == []
    assert d["phone_status"] == "likely"
    assert res.counts["band3"] == 1
    b2 = pq.read_table(res.path / "band2_weak_signals.parquet").to_pylist()
    assert ids["Charlie Plumbing"] not in {r["business_id"] for r in b2}
    with psycopg.connect(fresh_db) as c:  # audited like bands 1 and 2: outcomes get the band
        assert c.execute(
            "select status, row->>'dial_band' from export_items where business_id = %s",
            (ids["Delta Plumbing"],),
        ).fetchall() == [("band3", "3")]
    assert not list((tmp_path / "exports").glob(".band3-*"))  # spool removed


def test_lower_band_rules() -> None:
    from leads_engine.compliance.export import lower_band
    from leads_engine.compliance.gate import GateResult

    def inp(n: int, phone: str | None = "+15125550100", status: str = "unverified") -> Any:
        return replace(GOOD, n_reasons=n, phone_e164=phone, phone_status=status)

    low = GateResult("blocked", ("tier_below_B", "no_evidence_reasons"), ())
    assert lower_band(low, inp(0)) == "3"
    assert lower_band(GateResult("blocked", ("no_pain_evidence",), ()), inp(2)) == "2"
    listed = GateResult("blocked", ("tier_below_B", "phone_status_below_likely"), ())
    assert lower_band(listed, inp(0)) == "3"  # no website: phone listed, Band 3
    for hard in ("no_phone", "do_not_dial:quebec", "suppressed:phone_e164",
                 "business_flag:shared_phone", "phone_flag:toll_free", "dead:disqualified: is_chain"):  # fmt: skip
        assert lower_band(GateResult("blocked", ("tier_below_B", hard), ()), inp(0)) is None, hard
    assert lower_band(low, inp(0, phone=None)) is None
    assert lower_band(GateResult("pass", (), ()), inp(3)) is None


@pytest.mark.db
@needs_db
def test_band3_duplicate_listings_count_as_locations(fresh_db: str, tmp_path: Path) -> None:
    ids = _seed(fresh_db, tmp_path)
    with psycopg.connect(fresh_db, autocommit=True) as c:
        # Delta: no signal (Band 3), with a second listing in another city on Bravo's domain and
        # name (Band 3 duplicate of a Band 1 lead), and Charlie a Band 3 twin of Delta by phone.
        for name in ("Delta Plumbing", "Charlie Plumbing"):
            c.execute("delete from reasons where business_id = %s", (ids[name],))
            c.execute(
                "update scores set tier = 'D', total = 20 where business_id = %s", (ids[name],)
            )
        c.execute(
            "update phones set status = 'likely', e164 = '+13053740104' where business_id = %s",
            (ids["Charlie Plumbing"],),
        )
        c.execute(
            "update businesses set phone = '+13053740104', phone_status = 'likely' where id = %s",
            (ids["Charlie Plumbing"],),
        )
        c.execute("update scores set total = 10 where business_id = %s", (ids["Charlie Plumbing"],))
    res = _export(fresh_db, tmp_path)
    b3 = pq.read_table(res.path / "band3_no_signal.parquet").to_pylist()
    assert [r["name"] for r in b3] == ["Delta Plumbing"]  # Charlie folded into Delta
    assert b3[0]["locations"] == 2
    assert b3[0]["other_locations"][0]["city"] == "Tampa"
    assert res.counts["band3_duplicates"] == 1
    assert res.counts["multi_location_leads"] >= 1
    with psycopg.connect(fresh_db) as c:
        assert c.execute(
            "select row->>'locations' from export_items where business_id = %s",
            (ids["Delta Plumbing"],),
        ).fetchone() == ("2",)
        assert c.execute(
            "select count(*) from export_items where business_id = %s",
            (ids["Charlie Plumbing"],),
        ).fetchone() == (0,)


def test_merge_locations_skips_places_already_counted() -> None:
    from leads_engine.compliance.dedupe import merge_locations

    own = {"city": "Austin", "state": "TX", "postcode": "78701", "address": "1 Main St"}
    rec: dict[str, Any] = {"locations": 1, "other_locations": []}
    merge_locations(rec, own, [dict(own, phone_e164="+1"), {**own, "address": "9 Oak Ave"}])
    assert rec["locations"] == 2
    assert [x["address"] for x in rec["other_locations"]] == ["9 Oak Ave"]
