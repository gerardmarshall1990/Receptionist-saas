"""Granny-flat scanner: rule engine and placement solver on synthetic sites with known answers."""
import math

import numpy as np
import pytest
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon, box

from gsf.grannyflat.config import load
from gsf.grannyflat.placement import access_width, buildable_area, place, rear_yard, slope_under
from gsf.grannyflat.aerial import tile_name
from gsf.grannyflat.classify import apply_vision, classify_geometry
from gsf.grannyflat.pipeline import apply_lead_type, apply_olfp_near
from gsf.grannyflat.rules import (FAIL, PASS, REVIEW, coverage_rule, dwelling_rule, overlay_rule, site_status,
                                  title_rule, zone_rule)

CFG = load()
P3 = CFG["products"]["3bed"]["footprints"]
P2 = CFG["products"]["2bed"]["footprints"]


# ---- rules ---------------------------------------------------------------------------------------------
@pytest.mark.parametrize("zone,status,code", [
    ("Residential - Single House Zone", PASS, "ZONE_RESIDENTIAL"),
    ("Residential - Mixed Housing Suburban Zone", PASS, "ZONE_RESIDENTIAL"),
    ("Residential - Large Lot Zone", PASS, "ZONE_RESIDENTIAL"),
    ("Residential - Terrace Housing and Apartment Building Zone", PASS, "ZONE_RESIDENTIAL"),
    ("Rural - Countryside Living Zone", REVIEW, "ZONE_RURAL_REVIEW"),
    ("Business - Mixed Use Zone", FAIL, "ZONE_NOT_RESIDENTIAL"),
    (None, REVIEW, "ZONE_UNKNOWN"),
])
def test_zone_rule(zone, status, code):
    r = zone_rule(zone, CFG)
    assert (r.status, r.code) == (status, code) and r.reason


@pytest.mark.parametrize("t,s,status,code", [
    ("Freehold", "verified", PASS, "TITLE_FREEHOLD"),
    ("Cross-lease", "verified", REVIEW, "TITLE_CROSS_LEASE"),
    ("Unit title", "verified", REVIEW, "TITLE_UNIT"),
    ("Leasehold", "verified", REVIEW, "TITLE_LEASEHOLD"),
    (None, "unverified", REVIEW, "TITLE_UNVERIFIED"),
])
def test_title_rule(t, s, status, code):
    r = title_rule(t, s)
    assert (r.status, r.code) == (status, code)


def test_dwelling_rule():
    H = ("main_house", 150)
    assert dwelling_rule([H, ("shed", 12), ("garage", 30)], 1, CFG).code == "ONE_DWELLING"
    assert dwelling_rule([H, ("sleepout", 40)], 1, CFG).status == PASS
    r = dwelling_rule([H, ("second_dwelling", 108)], 1, CFG)
    assert (r.status, r.code) == (FAIL, "EXISTING_SECOND_DWELLING")
    r = dwelling_rule([H, ("unknown", 82)], 1, CFG)
    assert (r.status, r.code) == (REVIEW, "SECOND_OUTLINE_REVIEW")
    assert dwelling_rule([], 0, CFG).code == "NO_MAIN_OUTLINE"
    assert dwelling_rule([("unknown", 45)], 1, CFG).code == "NO_MAIN_OUTLINE"
    assert dwelling_rule([H], 2, CFG).code == "MULTI_ADDRESS"
    assert dwelling_rule([H, ("second_dwelling", 95)], 2, CFG).status == FAIL


def _o(i, w, h, x=0, y=0, use="Unknown"):
    g = box(x, y, x + w, y + h)
    return {"building_id": i, "area_m2": g.area, "geometry": g, "use": use}


def test_classify_geometry():
    front = LineString([(0, 0), (40, 0)])                  # road frontage along y = 0
    outl = [_o(1, 12, 15, 10, 15),                          # 180 m2 house
            _o(2, 3, 4, 30, 40),                            # 12 m2 shed
            _o(3, 6, 6, 2, 1),                              # 36 m2 compact, 1 m from frontage -> garage
            _o(4, 6, 6, 2, 40),                             # 36 m2 compact, far from frontage -> ambiguous
            _o(5, 10, 9.5, 25, 30),                         # 95 m2 -> second_dwelling
            _o(6, 8, 8, 25, 10)]                            # 64 m2, single address -> ambiguous
    c = {e["building_id"]: e for e in classify_geometry(outl, 1, front, None, CFG)}
    assert [c[i]["cls"] for i in range(1, 7)] == ["main_house", "shed", "garage", "ambiguous", "second_dwelling", "ambiguous"]
    assert c[3]["decided_by"] == "geometry" and "frontage 1.0 m" in c[3]["evidence"]
    # two addresses: the 64 m2 outline becomes a second dwelling on address evidence
    c2 = {e["building_id"]: e for e in classify_geometry(outl, 2, front, None, CFG)}
    assert (c2[6]["cls"], c2[6]["decided_by"]) == ("second_dwelling", "address")
    # long thin 36 m2 outline near the frontage is not "compact" -> ambiguous
    thin = [_o(1, 12, 15, 10, 15), _o(2, 2, 18, 0, 1)]
    assert {e["building_id"]: e["cls"] for e in classify_geometry(thin, 1, front, None, CFG)}[2] == "ambiguous"
    # largest outline below the main-house minimum -> no main house
    assert all(e["cls"] != "main_house" for e in classify_geometry([_o(1, 5, 8)], 1, front, None, CFG))


def test_apply_vision():
    amb = {"building_id": 1, "area_m2": 60, "cls": "ambiguous", "decided_by": "pending", "evidence": "x",
           "vision_label": None, "vision_confidence": None}
    assert apply_vision(amb, None, CFG)["cls"] == "unknown"
    assert "not visually classified" in apply_vision(amb, None, CFG)["evidence"]
    r = apply_vision(amb, {"label": "other", "confidence": 0.9, "rationale": "tennis court", "source": "aerial_review"}, CFG)
    assert (r["cls"], r["decided_by"]) == ("shed", "aerial_review")
    assert apply_vision(amb, {"label": "garage", "confidence": 0.9, "rationale": ""}, CFG)["cls"] == "garage"
    assert apply_vision(amb, {"label": "sleepout", "confidence": 0.8, "rationale": ""}, CFG)["cls"] == "sleepout"
    assert apply_vision(amb, {"label": "dwelling", "confidence": 0.95, "rationale": ""}, CFG)["cls"] == "second_dwelling"
    low = apply_vision(amb, {"label": "dwelling", "confidence": 0.5, "rationale": ""}, CFG)
    assert (low["cls"], low["decided_by"]) == ("unknown", "vision")
    assert apply_vision(amb, {"label": "unsure", "confidence": 0.9, "rationale": ""}, CFG)["cls"] == "unknown"


def test_aerial_tile_names():
    assert tile_name(1714250, 5981990) == "AZ30_1000_0114"
    assert tile_name(1730085, 6018000 - 43 * 720 - 5) == "AY30_1000_4447"
    assert tile_name(1732005, 5945995) == "BA31_1000_0101"


def test_lead_type():
    import pandas as pd
    df = pd.DataFrame([
        {"status": "pass", "reason_codes": "", "reasons": "", "fits_3bed": True, "fits_2bed": True, "fits_nogarage_3bed": True, "fits_nogarage_2bed": True},
        {"status": "pass", "reason_codes": "", "reasons": "", "fits_3bed": False, "fits_2bed": False, "fits_nogarage_3bed": False, "fits_nogarage_2bed": True},
        {"status": "review", "reason_codes": "X", "reasons": "x", "fits_3bed": False, "fits_2bed": False, "fits_nogarage_3bed": False, "fits_nogarage_2bed": False},
        {"status": "fail", "reason_codes": "Y", "reasons": "y", "fits_3bed": False, "fits_2bed": False, "fits_nogarage_3bed": True, "fits_nogarage_2bed": True},
    ])
    out = apply_lead_type(df, CFG)
    assert list(out["lead_type"]) == ["FITS", "FITS_IF_GARAGE_REMOVED", "NO_FIT", ""]
    assert list(out["status"]) == ["pass", "pass", "review", "fail"]       # a lead type, not a fail
    assert out.loc[1, "reason_codes"] == "FITS_IF_GARAGE_REMOVED"


def test_olfp_near_flags_pass_sites():
    import pandas as pd
    df = pd.DataFrame([
        {"status": "pass", "reason_codes": "", "reasons": "", "fits_3bed": True, "olfp_dist_3bed": 2.5, "fits_2bed": True, "olfp_dist_2bed": 4.0},
        {"status": "pass", "reason_codes": "", "reasons": "", "fits_3bed": True, "olfp_dist_3bed": 3.5, "fits_2bed": False, "olfp_dist_2bed": None},
        {"status": "fail", "reason_codes": "COVERAGE_OVER", "reasons": "x", "fits_3bed": True, "olfp_dist_3bed": 0.5, "fits_2bed": False, "olfp_dist_2bed": None},
    ])
    out = apply_olfp_near(df, CFG)
    assert list(out["status"]) == ["review", "pass", "fail"]
    assert out.loc[0, "reason_codes"] == "OLFP_NEAR"
    assert list(out["status_m2"]) == ["pass", "pass", "fail"]


def test_coverage_rule():
    # 600 m2 site, 180 m2 of buildings: +80 -> 43%, +64 -> 41%  -> pass
    r, cov = coverage_rule([150, 30], 600, CFG)
    assert r.status == PASS and cov["3bed"] == pytest.approx(260 / 600) and cov["2bed"] == pytest.approx(244 / 600)
    # 400 m2 site, 150 m2 house: 3-bed 57.5% fails, 2-bed 53.5% fails -> FAIL
    r, cov = coverage_rule([150], 400, CFG)
    assert r.status == FAIL and r.code == "COVERAGE_OVER"


def test_overlay_and_status():
    r = overlay_rule({"heritage": ["Sched 14.1"], "sea": []}, CFG)
    assert r.status == REVIEW and "OVERLAY_HERITAGE" in r.code
    assert overlay_rule({"heritage": [], "onf": []}, CFG).status == PASS
    assert site_status([zone_rule("Residential - Single House Zone", CFG), r]) == REVIEW
    assert site_status([zone_rule("Business - Mixed Use Zone", CFG), r]) == FAIL


# ---- placement -----------------------------------------------------------------------------------------
def lot(w, d):
    return box(0, 0, w, d)          # road along y = 0


def test_big_lot_fits_both_with_known_clearance():
    site = lot(20, 40)              # 800 m2
    house = box(4, 6, 16, 16)       # front of lot
    b = buildable_area(site, [house], [], [], CFG)
    pl = place(b, P3, CFG)
    assert pl.fits and pl.polygon.within(b)
    # rear clear area: x 2..18 (16 wide), y 18..38 (20 deep); best 3-bed is 8.2 x 9.95 (8x8.75 + eaves):
    # clearance = min((16-8.2)/2, (20-9.95)/2) = 3.9 or 7.2x12.9 rotated -> (16-12.9)/2... solver picks max
    assert pl.clearance == pytest.approx(max(min((16 - 8.2) / 2, (20 - 11.2) / 2),
                                             min((16 - 9.2) / 2, (20 - 9.95) / 2),
                                             min((16 - 7.2) / 2, (20 - 12.9) / 2),
                                             min((16 - 11.2) / 2, (20 - 8.2) / 2),
                                             min((16 - 12.9) / 2, (20 - 7.2) / 2)), abs=0.3)
    assert rear_yard(pl.polygon, house, Point(10, 0), site) is True


def test_narrow_lot_only_long_footprint_fits():
    site = lot(12, 50)              # 2 m setbacks -> 8 m clear width
    b = buildable_area(site, [box(2.5, 3, 9.5, 15)], [], [], CFG)
    pl = place(b, P3, CFG)
    # 7x10 -> 8.2 wide (too wide), 8x8.75 -> 9.2 wide (too wide), 6x11.7 -> 7.2 wide fits (clearance 0.4)
    assert pl.fits and tuple(pl.footprint) == (6.0, 11.7)
    assert pl.clearance == pytest.approx(0.4, abs=0.15)


def test_rotated_lot_needs_rotation():
    site = affinity.rotate(lot(14, 30), 37, origin=(0, 0))
    pl = place(buildable_area(site, [], [], [], CFG), P3, CFG)
    assert pl.fits
    assert min(abs(pl.rotation - 37) % 90, 90 - abs(pl.rotation - 37) % 90) <= 5


def test_hazard_removes_the_space():
    site = lot(14, 26)
    house = box(3, 3, 11, 12)
    flood = box(0, 14, 14, 26)       # rear yard is a flood plain
    assert place(buildable_area(site, [house], [], [], CFG), P2, CFG).fits
    assert not place(buildable_area(site, [house], [], [flood], CFG), P2, CFG).fits
    olfp = LineString([(7, 14), (7, 26)])   # path straight down the middle of the back yard
    with_path = place(buildable_area(site, [house], [], [olfp], CFG), P2, CFG)
    assert not with_path.fits


def test_garage_blocks_but_shed_rule_is_geometry():
    site = lot(16, 34)
    house = box(3, 3, 13, 13)
    garage = box(2, 16, 14, 30)      # big garage filling the back
    assert not place(buildable_area(site, [house], [garage], [], CFG), P2, CFG).fits


def test_access_width_side_path():
    site = lot(20, 40)
    house = box(5, 5, 17, 18)        # leaves a 5 m side path (x 0..5) and a 3 m one (x 17..20)
    free = site.difference(house)
    fp = box(6, 25, 14, 35)
    w = access_width(free, LineString([(0, 0), (20, 0)]), fp)
    assert w == pytest.approx(5.0, abs=0.1)


def test_slope_under_plane():
    from rasterio.transform import from_origin
    dem = np.fromfunction(lambda r, c: 0.1 * c, (60, 60))   # rises 0.1 per 1 m eastward
    t = from_origin(0, 60, 1, 1)
    mean, mx = slope_under(box(20, 20, 30, 30), dem, t)
    assert mean == pytest.approx(0.1, abs=1e-3) and mx == pytest.approx(0.1, abs=1e-3)


def test_accessory_and_shed_clearance_are_2m():
    # Granny-flat exemption: the flat sits >= 2 m from every building, garages and sheds included.
    site = lot(16, 30)
    garage = box(2, 10, 5, 22)                      # 36 m2 -> accessory
    shed = box(9, 2, 12, 5)                         # 9 m2 -> shed
    b = buildable_area(site, [], [shed], [], CFG, accessories=[garage])
    assert b.intersection(garage.buffer(1.99)).area == pytest.approx(0, abs=1e-6)
    assert b.intersection(shed.buffer(1.99)).area == pytest.approx(0, abs=1e-6)
    assert b.contains(box(7.1, 10, 14, 22).buffer(-0.01))   # beyond 2 m of the garage stays buildable
    cfg = {**CFG, "placement": {**CFG["placement"], "accessory_clearance_m": 1.0, "shed_clearance_m": 0}}
    b1 = buildable_area(site, [], [shed], [], cfg, accessories=[garage])
    assert b1.area > b.area                         # the clearances are config, not hard-coded


def test_vision_parses_and_caches(tmp_path, monkeypatch):
    import copy
    from types import SimpleNamespace
    from gsf.grannyflat.classify import Vision
    cfg = copy.deepcopy(CFG)
    cfg["storage"]["dir"] = str(tmp_path)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    v = Vision(cfg)
    assert not v.enabled and v.classify("b1", None, 60) is None          # no key -> unavailable
    png = tmp_path / "c.png"
    png.write_bytes(b"\x89PNG fake")
    calls = []

    def create(**kw):
        calls.append(kw)
        return SimpleNamespace(stop_reason="end_turn", content=[
            SimpleNamespace(type="text", text='{"label": "garage", "confidence": 0.86, "rationale": "door to driveway"}')])

    v.enabled = True
    v.client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=create)))
    r = v.classify("b1", str(png), 60)
    assert r == {"label": "garage", "confidence": 0.86, "rationale": "door to driveway"}
    assert calls[0]["output_config"]["format"]["type"] == "json_schema"
    assert v.classify("b1", str(png), 60)["label"] == "garage" and len(calls) == 1    # cached


def test_vision_budget_stops_calls(tmp_path):
    import copy
    from types import SimpleNamespace
    from gsf.grannyflat.classify import Vision
    cfg = copy.deepcopy(CFG)
    cfg["storage"]["dir"] = str(tmp_path)
    cfg["buildings"]["vision"]["budget_usd"] = 0.02
    v = Vision(cfg)
    png = tmp_path / "c.png"
    png.write_bytes(b"x")
    calls = []

    def create(**kw):
        calls.append(1)                     # 1,000 in + 500 out tokens = $0.014 per call at $4 / $20 per MTok
        return SimpleNamespace(stop_reason="end_turn", usage=SimpleNamespace(input_tokens=1000, output_tokens=500),
                               content=[SimpleNamespace(type="text", text='{"label": "garage", "confidence": 0.9, "rationale": ""}')])

    v.enabled, v.client = True, SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=create)))
    assert v.classify("a", str(png), 50) is not None
    assert v.classify("b", str(png), 50) is not None          # $0.014 < $0.02: still allowed
    assert v.classify("c", str(png), 50) is None              # $0.028 >= budget: stopped
    assert len(calls) == 2 and v.budget_hit and round(v.spent(), 3) == 0.028


def test_rent_used_applies_basis_adjustment_and_min_bonds():
    from gsf.grannyflat.rents import rent_used
    fin = {**CFG["finance"], "rent_basis": "lower_quartile", "rent_adjustment": 0.0, "min_bonds": 30}
    row = {"rent_2bed_lq": 540.0, "rent_2bed_median": 570.0, "rent_2bed_uq": 600.0, "bonds_2bed": 54}
    assert rent_used(row, "2bed", fin) == (540.0, "ok")
    assert rent_used(row, "2bed", {**fin, "rent_basis": "median", "rent_adjustment": -0.10}) == (513.0, "ok")
    assert rent_used({**row, "bonds_2bed": 18}, "2bed", fin) == (None, "only 18 bonds (< 30)")
    assert rent_used({**row, "rent_2bed_lq": None}, "2bed", fin)[0] is None


def test_likely_status():
    from gsf.grannyflat.rules import LIKELY
    amb = {"building_id": 1, "area_m2": 40, "cls": "ambiguous", "decided_by": "pending", "evidence": "x",
           "vision_label": None, "vision_confidence": None}
    rev = lambda lbl, c: apply_vision(amb, {"label": lbl, "confidence": c, "rationale": "", "source": "aerial_review"}, CFG)["cls"]  # noqa: E731
    assert rev("garage", 0.75) == "garage"
    assert rev("garage", 0.55) == "likely_accessory"
    assert rev("other", 0.50) == "likely_accessory"
    assert rev("sleepout", 0.49) == "unknown"
    assert rev("dwelling", 0.65) == "unknown"                 # a probable dwelling never becomes "likely"
    H = ("main_house", 150)
    r = dwelling_rule([H, ("likely_accessory", 40)], 1, CFG)
    assert (r.status, r.code) == (LIKELY, "SECOND_OUTLINE_LIKELY_ACCESSORY")
    assert dwelling_rule([H, ("likely_accessory", 40), ("unknown", 60)], 1, CFG).status == REVIEW
    assert dwelling_rule([H, ("likely_accessory", 40)], 2, CFG).code == "MULTI_ADDRESS"
    from gsf.grannyflat.rules import RuleResult
    ok = RuleResult("zone", PASS, "Z", "")
    assert site_status([ok, r]) == LIKELY
    assert site_status([RuleResult("title", REVIEW, "T", ""), r]) == REVIEW
    assert site_status([RuleResult("cov", FAIL, "C", ""), r]) == FAIL


def test_tile_bounds_round_trip():
    from gsf.grannyflat.aerial import tile_name, tiles_for_bounds
    from gsf.grannyflat.ingest import _tile_bounds
    for name in ("BA31_10000_0403", "AZ30_1000_0114", "BA31_1000_0101"):
        x0, y0, x1, y1 = _tile_bounds(name)
        assert tile_name((x0 + x1) / 2, (y0 + y1) / 2, int(name.split("_")[1])) == name
    assert (x1 - x0, y1 - y0) == (480, 720)
    b = _tile_bounds("BA31_10000_0403")
    assert tiles_for_bounds(b[0] + 1, b[1] + 1, b[2] - 1, b[3] - 1, scale=10000) == ["BA31_10000_0403"]


def test_tiers_crane_and_criteria():
    import pandas as pd
    from gsf.grannyflat.config import load
    from gsf.grannyflat.tiers import tiers
    cfg = load()
    base = {"status": "pass", "site_area_m2": 650, "fits_3bed": True, "clearance_3bed": 0.6, "rear_yard_3bed": True,
            "coverage_3bed": 0.30, "slope_mean_3bed": 0.10, "access_3bed": 4.0, "hazard_dist_3bed": 200,
            "olfp_dist_3bed": 200, "fits_2bed": False}
    rows = [base,
            {**base, "access_3bed": 2.0},                 # narrow: still Tier 1, crane needed, +crane cost
            {**base, "access_3bed": None},                # no frontage: not Tier 1
            {**base, "slope_mean_3bed": 0.13},            # steeper than 1:8
            {**base, "clearance_3bed": 0.4},
            {**base, "status": "likely"},
            {**base, "rear_yard_3bed": "False"},          # text from GeoPackage must not read as True
            {**base, "rear_yard_3bed": "True"}]
    t = tiers(pd.DataFrame(rows), cfg)
    assert list(t["tier"]) == ["tier1", "tier1", "", "tier2", "tier2", "", "tier2", "tier1"]   # no frontage: no tier at all
    c = t["crane_needed_3bed"]
    assert (not c.iloc[0]) and c.iloc[1] and pd.isna(c.iloc[2])
    p = cfg["products"]["3bed"]
    assert t["all_in_cost_3bed"].iloc[0] == p["unit_price"] + p["site_costs"]
    assert t["all_in_cost_3bed"].iloc[1] == p["unit_price"] + p["site_costs"] + cfg["finance"]["crane_cost"]
