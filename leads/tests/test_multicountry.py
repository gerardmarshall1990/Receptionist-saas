"""Stage 8 (multi-country): Canadian normalization, the website main-phone rule, calling windows,
Quebec openers."""

from __future__ import annotations

from datetime import time
from pathlib import Path

import psycopg
import pytest

from leads_engine import db
from leads_engine.compliance.export import best_call_window
from leads_engine.config_loader import load_config
from leads_engine.crawl.extract import _site_main_phone, extract
from leads_engine.crawl.html import Page, parse
from leads_engine.universe import normalize as nz
from leads_engine.universe.build import build
from leads_engine.universe.load import load
from tests.conftest import REAL_CONFIG, needs_db
from tests.test_build import raw

CFG = load_config(REAL_CONFIG)


def page(body: str, url: str = "https://acmeplumbing.ca/") -> Page:
    return parse(f"<html><head><title>Acme Plumbing</title></head><body>{body}</body></html>", url)


# ------------------------------------------------------------ normalization


@pytest.mark.parametrize(
    ("region", "country", "expected"),
    [("CA-QC", "CA", "QC"), ("ON", "CA", "ON"), ("CA-XX", "CA", None), ("US-TX", "US", "TX"),
     ("CA", "US", "CA"), ("TX", "CA", None), ("NSW", "AU", "NSW")],
)  # fmt: skip
def test_state_code_by_country(region: str, country: str, expected: str | None) -> None:
    assert nz.state_code(region, country) == expected


def test_canadian_postcodes_and_phones() -> None:
    assert nz.postcode_for("m5v3l9", "CA") == "M5V 3L9"
    assert nz.postcode_for("H2X 1Y4", "CA") == "H2X 1Y4"
    assert nz.postcode_for("12345", "CA") is None
    assert nz.postcode_for("78701-1234", "US") == "78701"
    toronto = nz.normalize_phone("(416) 362-4170", "CA")
    assert toronto is not None
    assert toronto.e164 == "+14163624170"
    assert not [f for f in toronto.flags if f.startswith("foreign:")]
    # A Canadian number on a US listing is still flagged foreign (and the reverse).
    us_view = nz.normalize_phone("(416) 362-4170", "US")
    assert us_view is not None
    assert "foreign:CA" in us_view.flags


# ------------------------------------------------------- website main phone

HOME_TEL = '<header><a href="tel:+14163624170">Call (416) 362-4170</a></header><p>Acme Plumbing</p>'


def test_main_phone_from_click_to_call_on_homepage() -> None:
    assert _site_main_phone([page(HOME_TEL)], "CA") == "+14163624170"


def test_main_phone_from_text_needs_two_pages() -> None:
    home = page("<p>Acme Plumbing, call 416-362-4170 today.</p>")
    contact = page("<p>Phone: 416-362-4170</p>", "https://acmeplumbing.ca/contact")
    assert _site_main_phone([home], "CA") is None
    assert _site_main_phone([home, contact], "CA") == "+14163624170"


def test_main_phone_skips_fax_toll_free_and_directories() -> None:
    fax = page('<a href="tel:+14163624171">x</a><p>Fax: 416-362-4171</p>')
    assert _site_main_phone([fax], "CA") is None
    toll = page('<a href="tel:+18005550199">1-800-555-0199</a>')
    assert _site_main_phone([toll], "CA") is None
    many = page("".join(f'<a href="tel:+1416362417{i}">x</a>' for i in range(5)))
    assert _site_main_phone([many], "CA") is None


def test_extract_adopts_site_phone_only_when_name_matches() -> None:
    biz = {"name_key": "acme plumbing", "category": "plumbing", "country": "CA", "phone": None}
    ex = extract([page(HOME_TEL)], biz, CFG)
    assert ex.site_main_phone == "+14163624170"
    assert "phone_from_site" in ex.flags
    other = {**biz, "name_key": "zephyr heating"}
    ex2 = extract([page(HOME_TEL)], other, CFG)
    assert ex2.site_main_phone is None
    assert "phone_from_site" not in ex2.flags


def test_listed_number_off_site_is_replaced_by_the_site_main_number() -> None:
    biz = {"name_key": "acme plumbing", "category": "plumbing", "country": "CA",
           "phone": "+14165550000"}  # fmt: skip
    ex = extract([page(HOME_TEL)], biz, CFG)
    assert ex.site_main_phone == "+14163624170"
    assert "phone_not_on_site" not in ex.flags
    # Listed number on the site: nothing changes.
    same = extract([page(HOME_TEL)], {**biz, "phone": "+14163624170"}, CFG)
    assert same.site_main_phone is None
    assert "phone_from_site" not in same.flags


# ---------------------------------------------------- windows and openers


def test_call_windows_clip_to_the_country_start() -> None:
    plumbing = CFG.categories["plumbing"]  # windows 08:00-09:00 and 16:00-18:00
    us = best_call_window(plumbing, "America/Chicago")
    ca = best_call_window(plumbing, "America/Toronto", time(9, 0))
    assert us is not None
    assert "08:00-09:00" in us
    assert ca == "Mon-Fri 16:00-18:00 (America/Toronto)"
    assert CFG.compliance.countries["CA"].calling_earliest == time(9, 0)


# ------------------------------------------------------------- end to end


@pytest.mark.db
@needs_db
def test_canadian_rows_load_with_provinces(fresh_db: str, tmp_path: Path) -> None:
    db.migrate(fresh_db)
    rows = [
        raw("c1", "Acme Plumbing", country="CA", region="CA-ON", city="Toronto", postcode="M5V 3L9",
            lat=43.64, lng=-79.39, websites=["acmeplumbing.ca"], phones=["+14163624170"]),
        raw("c2", "Plomberie Lavoie", country="CA", region="CA-QC", city="Montreal", postcode="H2X1Y4",
            lat=45.51, lng=-73.57, websites=["plomberielavoie.ca"], phones=None),
    ]  # fmt: skip
    out = tmp_path / "built_ca.parquet"
    build(tmp_path / "x", CFG, ["plumbing"], "2026-11-18.0", out, "seed", rows_in=rows)
    load(fresh_db, out, "all")
    with psycopg.connect(fresh_db) as c:
        got = c.execute(
            "select name, country, state, postcode, phone, tz from businesses order by name"
        ).fetchall()
    assert got == [
        ("Acme Plumbing", "CA", "ON", "M5V 3L9", "+14163624170", "America/Toronto"),
        ("Plomberie Lavoie", "CA", "QC", "H2X 1Y4", None, "America/Toronto"),
    ]


# v20: the precision sample's four misses (weak, generic-word name matches).
@pytest.mark.parametrize(
    ("name_key", "url", "title", "body", "adopt"),
    [
        ("jd lawyers llp", "https://tpilawyers.com/", "TPI Lawyers", "TPI Lawyers. Call 905-361-1500", False),
        ("capital immigrant consultant inc", "https://capic.ca/", "CAPIC",
         "Canadian Association of Professional Immigration Consultants. Phone: 416.483.7044", False),
        ("access immigration", "https://nexthomeimmigration.com/", "NextHome Immigration",
         "Easy access to services. NextHome Immigration (416) 833-0295", False),
        ("get pr", "https://getsetgoimmigration.com/", "Get Set Go", "Get Set Go Immigration 604-617-7786", False),
        ("stock family law llp", "https://stockfamilylaw.ca/", "Stock Family Law",
         "Stock Family Law. Call: (403) 767-2001", True),
        ("mckiggan hebert lawyers", "https://apmlawyers.com/", "McKiggan Hebert Lawyers",
         "McKiggan Hebert Lawyers CALL FOR A FREE CASE EVALUATION (902) 706-6684", True),
    ],
)  # fmt: skip
def test_v20_site_phone_needs_a_strong_name_match(
    name_key: str, url: str, title: str, body: str, adopt: bool
) -> None:
    num = body.rsplit(" ", 2)[-2:]
    pg = parse(
        f"<html><head><title>{title}</title></head><body><p>{body}</p>"
        f'<a href="tel:{"".join(num)}">call</a></body></html>',
        url,
    )
    biz = {"name_key": name_key, "category": "law_small", "country": "CA", "phone": None}
    ex = extract([pg], biz, CFG)
    assert (ex.site_main_phone is not None) is adopt


def test_gate_requires_pain_evidence() -> None:
    from dataclasses import replace

    from leads_engine.compliance.gate import evaluate
    from tests.test_compliance import GOOD

    weak = replace(GOOD, reason_signals=("single_phone_number", "no_online_booking"))
    assert "no_pain_evidence" in evaluate(weak, CFG.compliance).blocks
    pain = replace(GOOD, reason_signals=("limited_hours_text", "single_phone_number"))
    assert evaluate(pain, CFG.compliance).status == "pass"


# ---------------------------------------------- owner rules A-C (2026-12-20)


def test_tier_a_needs_a_strong_pain_signal() -> None:
    sc = CFG.scoring
    assert sc.tier_for(85, {"limited_hours_text", "single_phone_number"}) == "B"
    assert sc.tier_for(85, {"phone_only_booking"}) == "A"
    assert sc.tier_for(85, {"leave_message_text", "limited_hours_text"}) == "A"
    assert sc.tier_for(65, {"limited_hours_text"}) == "B"


def test_quebec_is_never_dialled() -> None:
    from dataclasses import replace

    from leads_engine.compliance.gate import evaluate
    from tests.test_compliance import GOOD

    qc = replace(GOOD, country="CA", state="QC")
    assert "do_not_dial:language" in evaluate(qc, CFG.compliance).blocks
    on = replace(GOOD, country="CA", state="ON")
    assert evaluate(on, CFG.compliance).status == "pass"


def test_dial_band_tags() -> None:
    from leads_engine.compliance.export import dial_band

    assert dial_band(["leave_message_text", "limited_hours_text"]) == "1-strong"
    assert dial_band(["phone_only_booking"]) == "1-strong"
    assert dial_band(["limited_hours_text", "single_phone_number"]) == "1-hours"
    assert CFG.experiment.dial_plan is not None
    assert CFG.experiment.dial_plan.band2_share == 0.10


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("For emergency maintenance after hours, call 555-0100.", True),
        ("Tenants: submit emergency maintenance requests 24/7.", True),
        ("Routine maintenance keeps your system running.", False),
    ],
)
def test_v21_property_management_emergency_line(text: str, expected: bool) -> None:
    from tests.test_crawl_extract import _p

    sig = extract(_p(text), {"name_key": "x", "category": "property_management"}, CFG).signals
    assert ("emergency_247_claim" in sig) is expected
