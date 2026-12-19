"""M2 legal rules for one detached minor dwelling. Pure functions; no I/O.

Each rule returns a RuleResult(rule, status, code, reason). Status: pass | review | fail.
Site status: fail if any rule fails; else review if any rule needs review; else pass.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

PASS, REVIEW, FAIL = "pass", "review", "fail"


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


def classify_outlines(outline_areas: list[float], cfg: dict) -> list[str]:
    """Class per outline, same order as the input: main | shed | accessory | possible_second | second.

    Main house = the largest outline if it is >= main_house_min_m2. Every other outline is classed by size.
    """
    r = cfg["rules"]
    classes = []
    main_i = max(range(len(outline_areas)), key=lambda i: outline_areas[i]) if outline_areas else None
    if main_i is not None and outline_areas[main_i] < r["main_house_min_m2"]:
        main_i = None
    for i, a in enumerate(outline_areas):
        if i == main_i:
            classes.append("main")
        elif a < r["shed_max_m2"]:
            classes.append("shed")
        elif a < r["accessory_max_m2"]:
            classes.append("accessory")
        elif a < r["second_dwelling_min_m2"]:
            classes.append("possible_second")
        else:
            classes.append("second")
    return classes


def describe_outlines(outline_areas: list[float], cfg: dict) -> str:
    names = {"main": "house", "shed": "shed", "accessory": "accessory", "possible_second": "possible 2nd dwelling",
             "second": "2nd dwelling"}
    pairs = sorted(zip(outline_areas, classify_outlines(outline_areas, cfg)), reverse=True)
    return "; ".join(f"{names[c]} {a:.0f} m²" for a, c in pairs) or "no outlines"


def dwelling_rule(outline_areas: list[float], cfg: dict) -> RuleResult:
    r = cfg["rules"]
    cls = classify_outlines(outline_areas, cfg)
    desc = describe_outlines(outline_areas, cfg)
    if "main" not in cls:
        return RuleResult("dwelling", REVIEW, "NO_MAIN_OUTLINE",
                          f"No outline ≥ {r['main_house_min_m2']} m² to be the main house (vacant or outline missing): {desc}")
    if "second" in cls:
        return RuleResult("dwelling", FAIL, "EXISTING_SECOND_DWELLING",
                          f"Second outline ≥ {r['second_dwelling_min_m2']} m²: {desc}")
    if "possible_second" in cls:
        return RuleResult("dwelling", REVIEW, "SECOND_OUTLINE_REVIEW",
                          f"Second outline {r['accessory_max_m2']}–{r['second_dwelling_min_m2']} m² could be a dwelling: {desc}")
    return RuleResult("dwelling", PASS, "ONE_DWELLING", f"One main house: {desc}")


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
    return PASS
