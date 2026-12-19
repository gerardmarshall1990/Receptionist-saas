"""Granny-flat scanner: rule engine and placement solver on synthetic sites with known answers."""
import math

import numpy as np
import pytest
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon, box

from gsf.grannyflat.config import load
from gsf.grannyflat.placement import access_width, buildable_area, place, rear_yard, slope_under
from gsf.grannyflat.pipeline import apply_olfp_near
from gsf.grannyflat.rules import (FAIL, PASS, REVIEW, classify_outlines, coverage_rule, dwelling_rule, overlay_rule, site_status,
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
    assert dwelling_rule([150, 12, 30], CFG).code == "ONE_DWELLING"        # house + shed + garage
    assert dwelling_rule([150, 59.9], CFG).code == "ONE_DWELLING"          # big garage = accessory
    r = dwelling_rule([194, 82], CFG)                                      # 60-90 m2 second outline
    assert (r.status, r.code) == (REVIEW, "SECOND_OUTLINE_REVIEW")
    r = dwelling_rule([163, 108], CFG)                                     # >= 90 m2 second outline
    assert (r.status, r.code) == (FAIL, "EXISTING_SECOND_DWELLING")
    assert dwelling_rule([150, 90], CFG).status == FAIL                    # boundary: 90 is a dwelling
    assert dwelling_rule([150, 60], CFG).code == "SECOND_OUTLINE_REVIEW"   # boundary: 60 is possible 2nd
    assert dwelling_rule([], CFG).code == "NO_MAIN_OUTLINE"
    assert dwelling_rule([45, 10], CFG).code == "NO_MAIN_OUTLINE"          # largest too small for a house
    assert dwelling_rule([45], CFG).status == REVIEW


def test_classify_outlines():
    assert classify_outlines([10, 200, 30, 75, 95], CFG) == ["shed", "main", "accessory", "possible_second", "second"]
    assert classify_outlines([50], CFG) == ["accessory"]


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


def test_accessory_clearance_is_1m_not_2m():
    # 16 m wide lot: 2 m setbacks -> x in [2, 14]. Garage at x 2..5 leaves 14-(5+c) of width for the flat.
    # 2-bed 5.5x10 + 0.6 eaves = 6.7 wide: fits with 1 m clearance (8 m free), not with 2 m dwelling separation (7 m free).
    site = lot(16, 30)
    garage = box(2, 10, 5, 22)                      # 36 m2 -> accessory
    b_acc = buildable_area(site, [], [], [], CFG, accessories=[garage])
    b_dw = buildable_area(site, [garage], [], [], CFG)
    assert b_acc.area > b_dw.area
    strip = box(6, 10, 14, 22)                      # free strip beside garage with 1 m clearance
    assert b_acc.contains(strip.buffer(-0.01))
    assert not b_dw.contains(strip.buffer(-0.01))
