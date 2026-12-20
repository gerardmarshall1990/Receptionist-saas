"""M2 legal rules for one detached minor dwelling. Pure functions; no I/O.

Each rule returns a RuleResult(rule, status, code, reason). Status: pass | review | fail.
Site status: fail if any rule fails; else review if any rule needs review; else likely if any rule is likely
(a second outline is probably a garage/sleepout/other but below the confidence cut-off); else pass.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

PASS, LIKELY, REVIEW, FAIL = "pass", "likely", "review", "fail"


@dataclass
class RuleResult:
    rule: str
    status: str
    code: str
    reason: str

    def to_dict(self):
        return asdict(self)


def zone_rule(zone: str | None, cfg: dict) -> RuleResult:
    r = cfg["rules"]
    if not zone:
        return RuleResult("zone", REVIEW, "ZONE_UNKNOWN", "No operative zone found on the site")
    if zone in r["pass_zones"]:
        return RuleResult("zone", PASS, "ZONE_RESIDENTIAL", f"{zone} (residential)")
    if zone in r.get("review_zones", []) or any(zone.startswith(p) for p in r.get("review_zone_prefixes", [])):
        return RuleResult("zone", REVIEW, "ZONE_RURAL_REVIEW", f"{zone}: check NES-DMRU rural standards")
    return RuleResult("zone", FAIL, "ZONE_NOT_RESIDENTIAL", f"{zone} is not a residential zone")


def title_rule(title_type: str | None, title_status: str | None) -> RuleResult:
    if title_type == "Freehold" and title_status == "verified":
        return RuleResult("title", PASS, "TITLE_FREEHOLD", "Freehold (LINZ)")
    if title_type and title_status == "verified":
        code = {"Cross-lease": "TITLE_CROSS_LEASE", "Unit title": "TITLE_UNIT", "Leasehold": "TITLE_LEASEHOLD"}.get(
            title_type, "TITLE_OTHER")
        return RuleResult("title", REVIEW, code, f"{title_type} (LINZ): owner consent / title structure to check")
    return RuleResult("title", REVIEW, "TITLE_UNVERIFIED", "Title type not confirmed by LINZ")


_NAMES = {"main_house": "house", "garage": "garage", "sleepout": "sleepout", "second_dwelling": "2nd dwelling",
          "shed": "shed", "unknown": "unknown", "likely_accessory": "probably accessory"}


def describe_classes(classes: list[tuple[str, float]]) -> str:
    """[(cls, area_m2)] -> 'house 194 m²; garage 30 m²'."""
    return "; ".join(f"{_NAMES.get(c, c)} {a:.0f} m²" for c, a in sorted(classes, key=lambda t: -t[1])) or "no outlines"


def dwelling_rule(classes: list[tuple[str, float]], n_addresses: int, cfg: dict) -> RuleResult:
    """classes: [(cls, area_m2)] from the building classifier. Order: no main house -> review;
    second_dwelling -> fail; unknown second outline -> review; 2+ addresses without a 2nd dwelling found -> review."""
    b = cfg["buildings"]
    cls = [c for c, _ in classes]
    desc = describe_classes(classes)
    addr = f"; {n_addresses} LINZ addresses" if n_addresses else ""
    if "main_house" not in cls:
        return RuleResult("dwelling", REVIEW, "NO_MAIN_OUTLINE",
                          f"No outline ≥ {b['main_house_min_m2']} m² to be the main house (vacant or outline missing): {desc}{addr}")
    if "second_dwelling" in cls:
        return RuleResult("dwelling", FAIL, "EXISTING_SECOND_DWELLING", f"Existing second dwelling: {desc}{addr}")
    if "unknown" in cls:
        return RuleResult("dwelling", REVIEW, "SECOND_OUTLINE_REVIEW", f"Second outline could be a dwelling: {desc}{addr}")
    if "likely_accessory" in cls and n_addresses < b["multi_address_min_addresses"]:
        return RuleResult("dwelling", LIKELY, "SECOND_OUTLINE_LIKELY_ACCESSORY",
                          f"Second outline probably not a dwelling (aerial check below the confidence cut-off): {desc}{addr}")
    if n_addresses >= b["multi_address_min_addresses"]:
        return RuleResult("dwelling", REVIEW, "MULTI_ADDRESS",
                          f"{n_addresses} LINZ addresses on the parcel but no separate second dwelling outline "
                          f"(attached unit or duplex?): {desc}")
    return RuleResult("dwelling", PASS, "ONE_DWELLING", f"One main house: {desc}{addr}")


def coverage_after(outline_areas: list[float], site_area: float, roof_m2: float, shed_max_m2: float = 0) -> float:
    """Building coverage after adding the flat. Every outline counts (sheds included: coverage is all buildings)."""
    return (sum(outline_areas) + roof_m2) / site_area if site_area > 0 else float("inf")


def coverage_rule(outline_areas: list[float], site_area: float, cfg: dict) -> tuple[RuleResult, dict[str, float]]:
    cov = {k: coverage_after(outline_areas, site_area, p["roof_allowance_m2"]) for k, p in cfg["products"].items()}
    limit = cfg["rules"]["max_coverage"]
    ok = [k for k, v in cov.items() if v <= limit]
    txt = ", ".join(f"{cfg['products'][k]['label']} {v:.0%}" for k, v in cov.items())
    if ok:
        return RuleResult("coverage", PASS, "COVERAGE_OK", f"Coverage after flat: {txt} (limit {limit:.0%})"), cov
    return RuleResult("coverage", FAIL, "COVERAGE_OVER", f"Coverage after flat over {limit:.0%}: {txt}"), cov


def overlay_rule(hits: dict[str, list[str]], cfg: dict) -> RuleResult:
    names = {"heritage": "Historic heritage", "special_character": "Special character", "sea": "SEA",
             "onf": "Outstanding natural feature", "onl": "Outstanding natural landscape"}
    found = [f"{names.get(k, k)}{' (' + ', '.join(v) + ')' if v else ''}" for k, v in hits.items()
             if k in cfg["rules"]["review_overlays"] and v is not None and v != []]
    if found:
        codes = "+".join(f"OVERLAY_{k.upper()}" for k, v in hits.items() if v)
        return RuleResult("overlay", REVIEW, codes, "Overlay on site: " + "; ".join(found))
    return RuleResult("overlay", PASS, "NO_OVERLAY", "No heritage / special character / SEA / ONF / ONL overlay")


def site_status(results: list[RuleResult]) -> str:
    if any(r.status == FAIL for r in results):
        return FAIL
    if any(r.status == REVIEW for r in results):
        return REVIEW
    if any(r.status == LIKELY for r in results):
        return LIKELY
    return PASS
