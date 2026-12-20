"""Tier 1 / Tier 2 (config `presets`), crane flag and all-in cost per product. Shared by the leads export and the
progress counter so both count the same way. Works on any frame with the placement columns (fits_<k>,
clearance_<k>, rear_yard_<k>, coverage_<k>, slope_mean_<k>, access_<k>, hazard_dist_<k>, olfp_dist_<k>) plus
status and site_area_m2."""
from __future__ import annotations

import pandas as pd


def _col(df: pd.DataFrame, c: str, default):
    return df[c] if c in df else pd.Series(default, index=df.index)


def _bool(s: pd.Series) -> pd.Series:
    """Booleans that may have round-tripped through GeoPackage as text ("True"/"False"); missing -> False.
    (A plain astype(bool) would turn the text "False" into True.)"""
    m = {True: True, False: False, "True": True, "False": False, "true": True, "false": False, 1: True, 0: False}
    return s.map(lambda v: m.get(v, False) if not isinstance(v, float) else False).astype(bool)


def crane_needed(df: pd.DataFrame, key: str, cfg: dict) -> pd.Series:
    """True when the clear access to the placed footprint is narrower than finance.crane_below_access_m.
    NA when there is no access figure (no road frontage / no fit)."""
    acc = pd.to_numeric(_col(df, f"access_{key}", None), errors="coerce")
    out = (acc < cfg["finance"]["crane_below_access_m"]).astype("boolean")
    return out.mask(acc.isna())


def all_in_cost(df: pd.DataFrame, key: str, cfg: dict) -> pd.Series:
    p = cfg["products"][key]
    base = p["unit_price"] + p["site_costs"]
    crane = crane_needed(df, key, cfg).fillna(False).astype(bool)
    return pd.Series(base, index=df.index) + crane * cfg["finance"]["crane_cost"]


def meets(df: pd.DataFrame, key: str, preset: dict, cfg: dict) -> pd.Series:
    """Does product `key` fit and meet every criterion of `preset`? (status handled in `tiers`)."""
    num = lambda c, d: pd.to_numeric(_col(df, c, d), errors="coerce").fillna(d)  # noqa: E731
    ok = _bool(_col(df, f"fits_{key}", False))
    ok &= num(f"olfp_dist_{key}", 1e9) >= cfg["placement"]["olfp_near_m"]       # would be OLFP_NEAR review
    ok &= num(f"clearance_{key}", -1) >= preset["min_clearance_m"]
    ok &= num(f"coverage_{key}", 9) <= preset["max_coverage"]
    ok &= pd.to_numeric(df["site_area_m2"], errors="coerce").fillna(0) >= preset["min_parcel_m2"]
    ok &= num(f"slope_mean_{key}", 9) <= preset["max_mean_slope"]
    ok &= num(f"hazard_dist_{key}", -1) >= preset["min_hazard_distance_m"]
    acc = num(f"access_{key}", -1)
    if preset.get("crane_ok"):
        ok &= acc >= 0                     # a road frontage and a route exist; width handled by crane_needed
    else:
        ok &= acc >= preset["min_access_m"]
    if preset.get("rear_yard_only"):
        ok &= _bool(_col(df, f"rear_yard_{key}", False))
    return ok


def tiers(df: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    """Adds tier1_<k>, tier2_<k>, crane_needed_<k>, all_in_cost_<k> and `tier` ("tier1" | "tier2" | "")."""
    out = pd.DataFrame(index=df.index)
    t1_any = pd.Series(False, index=df.index)
    t2_any = pd.Series(False, index=df.index)
    for key in cfg["products"]:
        row_ok = {}
        for name in ("tier1", "tier2"):
            pre = cfg["presets"][name]
            ok = meets(df, key, pre, cfg)
            if pre.get("status", "pass_only") == "pass_only":
                ok &= df["status"] == "pass"
            row_ok[name] = ok
        out[f"tier1_{key}"] = row_ok["tier1"]
        out[f"tier2_{key}"] = row_ok["tier2"] & ~row_ok["tier1"]
        out[f"crane_needed_{key}"] = crane_needed(df, key, cfg)
        out[f"all_in_cost_{key}"] = all_in_cost(df, key, cfg)
        t1_any |= row_ok["tier1"]
        t2_any |= row_ok["tier2"]
    out["tier"] = ""
    out.loc[t2_any, "tier"] = "tier2"
    out.loc[t1_any, "tier"] = "tier1"
    return out
