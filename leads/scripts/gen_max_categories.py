# ruff: noqa: E501  (generated config text and brand lists)
"""Generate the max-database category configs (owner, 2026-12-21; approved category review).

    uv run python scripts/gen_max_categories.py <census codes csv> [--write]

The csv is the US census of primary codes (hierarchy,code,basic_category,n). Every code goes to
exactly one category: the group of its most common hierarchy (scripts/category_review.py), minus
codes an existing hand-written category already owns, with the owner's splits (low value,
walk-in, crisis lines removed). Writes config/categories/<slug>.yaml for the generated slugs only
(hand-written categories are never touched) and prints a code-count summary.
"""

from __future__ import annotations

import collections
import csv
import sys
from pathlib import Path
from typing import Any

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent))
from category_review import group

ROOT = Path(__file__).resolve().parents[1]
CAT_DIR = ROOT / "config" / "categories"
RELEASE = "2026-11-18.0"

# Never included anywhere: an AI must not answer crisis lines (owner, 2026-12-21).
NEVER = {
    "crisis_intervention_service",
    "suicide_prevention_service",
    "behavioral_or_crisis_service",
}

# Codes the owner moved into their own low-value / walk-in categories.
SPLITS = {
    "car_wash": "auto_walk_in",
    "oil_change_station": "auto_walk_in",
    "dry_cleaning": "cleaning_walk_in",
    "real_estate_agent": "real_estate_agent",
    "apartment_agent": "real_estate_agent",
    "outpatient_care_facility": "health_low_value",
    "surgery_center": "health_low_value",
    "diagnostic_imaging": "health_low_value",
    "radiology": "health_low_value",
    "anesthesiology": "health_low_value",
    "engineering_service": "engineering",
    "civil_engineer": "engineering",
    "structural_engineer": "engineering",
    "mechanical_engineer": "engineering",
    "professional_service": "professional_general",
    "financial_service": "financial_general",
}

GROUP_SLUG = {
    "Cleaning": "cleaning",
    "Moving and storage": "moving_storage",
    "Home care and senior living": "home_care",
    "Trades and home services": "home_services",
    "Veterinary": "pet_services",  # leftovers only; vet clinics are the `veterinary` category
    "Health and medical": "health_medical",
    "Beauty and wellness": "beauty_wellness",
    "Pet services": "pet_services",
    "Legal": "legal_services",
    "Accounting, tax and finance": "accounting_tax",
    "Insurance": "insurance_other",
    "Mortgage": "mortgage",
    "Real estate and property management": "real_estate_services",
    "Auto": "auto_services",
    "Restaurants and catering": "restaurants_catering",
    "Events and venues": "events_venues",
    "Childcare": "childcare",
    "Education and tutoring": "education_tutoring",
    "Fitness studios": "fitness",
    "Funeral homes": "funeral_homes",
}

# slug: (label, value_weight, crawl_wave, walk_in, kind). Value weights are first guesses (owner's
# "low value" = 0.15-0.25, walk-in = 0.10); the weekly refit replaces them with outcome data.
SPECS: dict[str, tuple[str, float, int, bool, str]] = {
    "health_medical": ("Health and medical clinics and specialists", 0.75, 1, False, "health"),
    "health_low_value": (
        "Health: facilities, imaging, surgery centres (low value)",
        0.25,
        2,
        False,
        "health",
    ),
    "home_services": ("Trades and home services", 0.70, 1, False, "trades"),
    "engineering": ("Engineering services (low value)", 0.25, 2, False, "professional"),
    "legal_services": (
        "Legal services (other practice areas, notaries, investigators)",
        0.50,
        1,
        False,
        "professional",
    ),
    "real_estate_agent": ("Real estate agents (low value)", 0.25, 1, False, "professional"),
    "real_estate_services": (
        "Real estate services (brokerages, surveyors, escrow)",
        0.45,
        1,
        False,
        "professional",
    ),
    "auto_services": (
        "Auto services (glass, detailing, tyres, truck, boat, RV, motorcycle)",
        0.55,
        1,
        False,
        "trades",
    ),
    "auto_dealer": ("Independent vehicle dealers", 0.40, 1, False, "retail"),
    "auto_walk_in": ("Car wash and oil change (walk-in, lowest value)", 0.10, 3, True, "walk_in"),
    "insurance_other": ("Insurance (other lines)", 0.50, 1, False, "professional"),
    "accounting_tax": (
        "Accounting, tax, bookkeeping and financial advice",
        0.60,
        1,
        False,
        "professional",
    ),
    "mortgage": ("Mortgage brokers and lenders", 0.55, 2, False, "professional"),
    "professional_general": (
        "Professional services, uncategorised (low value)",
        0.15,
        3,
        False,
        "professional",
    ),
    "financial_general": (
        "Financial services, uncategorised (low value)",
        0.15,
        3,
        False,
        "professional",
    ),
    "home_care": ("Home care, hospice and senior living", 0.65, 2, False, "health"),
    "cleaning": ("Cleaning services", 0.45, 2, False, "trades"),
    "cleaning_walk_in": ("Dry cleaning (walk-in, lowest value)", 0.10, 3, True, "walk_in"),
    "moving_storage": ("Moving, junk removal and storage", 0.50, 2, False, "trades"),
    "childcare": ("Childcare and preschools", 0.55, 2, False, "family"),
    "education_tutoring": ("Tutoring and specialty schools", 0.45, 2, False, "family"),
    "pet_services": ("Pet services (grooming, boarding, training)", 0.40, 2, False, "family"),
    "funeral_homes": ("Funeral homes", 0.55, 2, False, "professional"),
    "beauty_wellness": (
        "Beauty and wellness (salons, barbers, spas, massage)",
        0.45,
        3,
        False,
        "beauty",
    ),
    "restaurants_catering": ("Restaurants and catering", 0.35, 3, False, "restaurant"),
    "events_venues": ("Events, venues and event services", 0.50, 3, False, "events"),
    "fitness": ("Fitness studios, gyms and instructors", 0.40, 3, False, "fitness"),
}

DEALER_CODES = [
    "vehicle_dealer", "auto_dealer", "used_auto_dealer", "auto_broker", "motorcycle_dealer",
    "recreational_vehicle_dealer", "boat_dealer", "trailer_dealer", "truck_dealer",
    "golf_cart_dealer", "commercial_vehicle_dealer", "motorsport_vehicle_dealer", "scooter_dealer",
]  # fmt: skip
# Franchise (new-car) dealers and dealer groups: chain/franchise rules apply (owner, 2026-12-21).
DEALER_FRANCHISE = [
    "acura", "audi", "bmw", "buick", "cadillac", "chevrolet", "chrysler", "dodge", "fiat", "ford",
    "genesis", "gmc", "honda", "hyundai", "infiniti", "jaguar", "jeep", "kia", "land rover", "lexus",
    "lincoln", "mazda", "mercedes", "mini of", "mitsubishi", "nissan", "porsche", "ram ", "subaru",
    "tesla", "toyota", "volkswagen", "volvo", "harley-davidson", "harley davidson", "polaris",
    "can-am", "carmax", "carvana", "autonation", "drivetime", "america's car-mart", "enterprise car sales",
    "hertz car sales", "camping world", "lazydays", "marinemax", "penske", "lithia", "hendrick",
    "sonic automotive", "group 1 automotive", "asbury automotive", "u-haul",
]  # fmt: skip

# Brands that are also place or common names ("Lincoln Auto Sales" in Lincoln, NE): prefix only.
AMBIGUOUS_BRANDS = {"lincoln", "genesis", "ram", "mini of", "dodge", "jaguar", "mercedes"}

# ------------------------------------------------------------- per-kind templates

PAIN = {
    "health": ["accepting new patients", "call to schedule", "call our office", "leave a message",
               "we'll call you back", "closed for lunch", "call for an appointment"],
    "trades": ["call for a free estimate", "call for a quote", "leave a message", "we'll call you back",
               "call today", "emergency service", "call to book"],
    "professional": ["call for a consultation", "call to schedule", "leave a message",
                     "we'll call you back", "call our office", "by appointment only"],
    "retail": ["call for availability", "call to schedule a test drive", "leave a message",
               "we'll call you back", "by appointment only"],
    "walk_in": ["call for hours", "leave a message", "we'll call you back", "call ahead", "call for pricing"],
    "family": ["call to schedule a tour", "call to enroll", "call to book", "leave a message",
               "we'll call you back", "call for availability"],
    "beauty": ["call to book", "call for an appointment", "by appointment only", "leave a message",
               "we'll call you back", "walk-ins welcome"],
    "restaurant": ["call for reservations", "call to order", "call for catering", "leave a message",
                   "we'll call you back", "large parties call"],
    "events": ["call for availability", "call to book", "call for a quote", "leave a message",
               "we'll call you back", "call to schedule a tour"],
    "fitness": ["call to book", "call for a free class", "call for membership", "leave a message",
                "we'll call you back", "call to schedule"],
}  # fmt: skip
REVIEW_PAIN = ["never answers", "went to voicemail", "voicemail", "couldn't get through", "on hold",
               "never called back", "hard to reach"]  # fmt: skip
NEGATIVE = ["our call center", "central scheduling", "24/7 answering", "call center"]
WINDOWS = {
    "restaurant": [("tue", "wed", "thu"), "14:30", "16:30", "Between lunch and dinner service."],
    "beauty": [("tue", "wed", "thu"), "10:00", "11:30", "Before the midday rush."],
    "fitness": [("tue", "wed", "thu"), "10:00", "12:00", "After morning classes."],
}
DEFAULT_WINDOW = [("tue", "wed", "thu"), "10:00", "11:30", "Mid-morning, after the opening rush."]
SECOND_WINDOW = [("tue", "wed", "thu"), "14:00", "16:00", "Early afternoon."]
STAFF = {
    "health": (2, 6, 20),
    "restaurant": (3, 10, 20),
    "events": (1, 5, 20),
    "fitness": (1, 6, 20),
}
OPENERS = {
    "health": ("patients", "a new patient"),
    "trades": ("customers", "a customer with a job"),
    "professional": ("clients", "a new client"),
    "retail": ("buyers", "a buyer"),
    "walk_in": ("customers", "a customer"),
    "family": ("families", "a parent"),
    "beauty": ("clients", "a client"),
    "restaurant": ("guests", "a guest booking a table or an order"),
    "events": ("clients", "someone planning an event"),
    "fitness": ("members", "a new member"),
}
# National brands matched at the START of the normalized name (seed list; the domain rule catches the rest).
CHAIN_START = {
    "health": ["concentra", "minuteclinic", "aspen dental", "pearle vision", "lenscrafters",
               "miracle-ear", "beltone", "hearusa", "quest diagnostics", "labcorp", "davita",
               "fresenius", "patient first", "medexpress", "carbon health", "one medical"],
    "trades": ["roto-rooter", "mr. rooter", "servpro", "servicemaster", "one hour heating",
               "ars rescue rooter", "mr. electric", "mr. handyman", "mr. appliance",
               "benjamin franklin plumbing", "mister sparky", "window world", "renewal by andersen",
               "bath fitter", "re-bath", "terminix", "orkin", "truly nolen", "trugreen"],
    "professional": ["h&r block", "jackson hewitt", "liberty tax", "edward jones", "ameriprise",
                     "keller williams", "re/max", "remax", "coldwell banker", "century 21",
                     "berkshire hathaway homeservices", "exp realty", "sotheby's",
                     "rocket mortgage", "state farm", "allstate", "farmers insurance"],
    "retail": [],  # auto_dealer uses DEALER_FRANCHISE
    "family": ["kindercare", "la petite academy", "goddard school", "primrose school",
               "the learning experience", "kumon", "mathnasium", "sylvan learning",
               "huntington learning", "banfield", "petsmart", "petco", "two men and a truck",
               "public storage", "extra space storage", "cubesmart", "u-haul", "molly maid",
               "merry maids", "the cleaning authority", "dignity memorial", "visiting angels",
               "home instead", "right at home", "comfort keepers"],
    "beauty": ["great clips", "supercuts", "sport clips", "fantastic sams", "regis salon",
               "massage envy", "hand & stone", "european wax center", "drybar", "ulta"],
    "restaurant": ["mcdonald", "burger king", "subway", "wendy's", "taco bell", "domino's",
                   "pizza hut", "applebee's", "chili's", "olive garden", "ihop", "denny's",
                   "cracker barrel", "red lobster", "outback steakhouse", "panera", "chipotle"],
    "events": ["dave & buster's", "main event", "topgolf", "chuck e. cheese", "sky zone",
               "urban air"],
    "fitness": ["planet fitness", "anytime fitness", "la fitness", "24 hour fitness",
                "crunch fitness", "orangetheory", "f45", "gold's gym", "snap fitness",
                "pure barre", "club pilates", "corepower yoga", "ymca"],
    "walk_in": ["jiffy lube", "valvoline", "take 5", "quick lane", "mister car wash",
                "zips car wash", "tide dry cleaners", "grease monkey"],
}  # fmt: skip
CHAIN_START_SLUG = {
    "auto_services": ["safelite", "firestone", "goodyear", "midas", "meineke", "pep boys",
                      "monro", "tire kingdom", "discount tire", "les schwab", "aamco", "maaco",
                      "caliber collision", "gerber collision", "service king", "big o tires",
                      "tires plus", "jiffy lube", "valvoline", "christian brothers automotive"],
}  # fmt: skip
CHAIN_CONTAINS = {
    "health": ["hospital", "health system", "medical center", "university"],
    "professional": ["university"],
    "family": ["university", "school district", "ymca", "kindercare", "la petite academy",
               "goddard school", "primrose school", "the learning experience", "kumon", "mathnasium",
               "sylvan learning", "huntington learning", "banfield", "vca ", "petsmart", "petco"],
    "beauty": ["great clips", "supercuts", "sport clips", "fantastic sams", "regis salon",
               "massage envy", "hand & stone", "european wax center", "drybar", "ulta"],
    "restaurant": ["mcdonald", "burger king", "subway", "wendy's", "taco bell", "domino's",
                   "pizza hut", "applebee's", "chili's", "olive garden", "ihop", "denny's",
                   "cracker barrel", "red lobster", "outback steakhouse", "panera", "chipotle"],
    "fitness": ["planet fitness", "anytime fitness", "la fitness", "24 hour fitness", "crunch fitness",
                "orangetheory", "f45", "gold's gym", "snap fitness", "pure barre", "club pilates",
                "corepower yoga", "ymca"],
    "walk_in": ["jiffy lube", "valvoline", "take 5", "quick lane", "mister car wash", "zips car wash",
                "tide dry cleaners", "grease monkey"],
}  # fmt: skip
KEYWORDS = {
    "health": ["university of", "school of", "veterans affairs", "va medical", "county health"],
    "family": ["university of", "public school", "school district", "elementary school", "high school"],
}  # fmt: skip


def spec_yaml(slug: str, codes: list[tuple[str, int]], rank: int) -> dict[str, Any]:
    label, value, wave, walk_in, kind = SPECS[slug]
    who, one = OPENERS[kind]
    days, start, end, why = WINDOWS.get(kind, DEFAULT_WINDOW)
    windows = [{"days": list(days), "start": start, "end": end, "why": why}]
    if kind not in WINDOWS:
        d2, s2, e2, w2 = SECOND_WINDOW
        windows.append({"days": list(d2), "start": s2, "end": e2, "why": w2})
    lo, typ, hi = STAFF.get(kind, (1, 4, 20))
    total = sum(n for _, n in codes)
    # Brand names are matched at the start of the name ("Toyota of X") and anywhere ("X Ford").
    patterns = (
        DEALER_FRANCHISE if slug == "auto_dealer" else CHAIN_START_SLUG.get(slug, CHAIN_START[kind])
    )
    return {
        "slug": slug,
        "label": label,
        "rank": rank,
        "pilot_phase": None,
        "niche_knowledge_slug": None,
        "value_weight": value,
        "crawl_wave": wave,
        "walk_in": walk_in,
        "why_converts": [
            f"Every missed call is {one} who calls the next business instead.",
            "Small teams are busy with the work itself; the phone is answered when someone is free.",
        ],
        "source_codes": {
            "status": "confirmed",
            "overture_release": RELEASE,
            "osm": [],
            "note": f"Generated by scripts/gen_max_categories.py (owner-approved review, 2026-12-21). "
            f"US primary listings: {total:,} across {len(codes)} codes.",
        },
        "subcategories": [
            {
                "slug": slug,
                "label": label,
                "include": True,
                "overture_codes": sorted(c for c, _ in codes),
            }
        ],
        "pain_keywords": PAIN[kind],
        "review_pain_keywords": REVIEW_PAIN,
        "negative_keywords": NEGATIVE,
        "exclusions": {
            "chain_name_patterns": patterns,
            "chain_name_contains": (
                [b for b in DEALER_FRANCHISE if b.strip() not in AMBIGUOUS_BRANDS]
                if slug == "auto_dealer"
                else CHAIN_CONTAINS.get(kind, [])
            ),
            "keywords": KEYWORDS.get(kind, ["university of"]),
            "note": "Seed list; the site-at-many-locations, name-network and Wikidata brand rules catch the rest."
            + (
                " Franchise (new-car) dealers and dealer groups are excluded by brand."
                if slug == "auto_dealer"
                else ""
            ),
        },
        "staff_target": {"min": lo, "typical": typ, "max": hi, "hard_max": min(50, hi * 2)},
        "best_call_windows": windows,
        "opener_templates": [
            {
                "id": "leave_a_message",
                "requires_signal": "leave_message_text",
                "template": f"Your site asks {who} to leave a message, and {one} usually calls the next business instead.",
            },
            {
                "id": "phone_only",
                "requires_signal": "phone_only_booking",
                "template": f"It looks like {who} can only reach {{name}} by phone, so every call you miss is at risk.",
            },
            {
                "id": "hiring_front_desk",
                "requires_signal": "hiring_receptionist",
                "template": "I noticed {name} is hiring for the front desk, and we can answer every call starting this week while you hire.",
            },
            {
                "id": "limited_hours",
                "requires_signal": "limited_hours_text",
                "template": f"I noticed {{name}} is closed {{evidence}}, which is when a lot of {who} call.",
            },
        ],
        "open_questions": [f"Value weight {value:.2f} is a first guess; refit from dial outcomes."],
    }


def main() -> None:
    from leads_engine.config_loader import load_config

    cfg = load_config(ROOT / "config")
    generated = set(SPECS)
    owned = {
        c: s
        for s, cat in cfg.categories.items()
        if s not in generated
        for c in [*cat.included_codes, *cat.excluded_codes]
    }
    totals: collections.Counter[str] = collections.Counter()
    best: dict[str, tuple[int, str]] = {}
    with open(sys.argv[1]) as fh:
        for r in csv.DictReader(fh):
            n, code, h = int(r["n"]), r["code"], r["hierarchy"] or ""
            totals[code] += n
            if code not in best or n > best[code][0]:
                best[code] = (n, h)
    by_slug: dict[str, list[tuple[str, int]]] = collections.defaultdict(list)
    for code, (_, h) in best.items():
        if code in NEVER or code in owned:
            continue
        if code in DEALER_CODES:
            slug = "auto_dealer"
        elif code in SPLITS:
            slug = SPLITS[code]
        else:
            g = group(h)
            if g is None:
                continue
            slug = GROUP_SLUG[g]
        by_slug[slug].append((code, totals[code]))
    start = max(c.rank for s, c in cfg.categories.items() if s not in generated) + 1
    order = sorted(SPECS, key=lambda s: (SPECS[s][2], -SPECS[s][1], s))
    grand = 0
    for i, slug in enumerate(order):
        codes = by_slug.get(slug, [])
        n = sum(x for _, x in codes)
        grand += n
        print(f"{start + i:>3} {slug:<22} wave {SPECS[slug][2]} value {SPECS[slug][1]:.2f}"
              f" {len(codes):>4} codes {n:>10,}")  # fmt: skip
        if "--write" in sys.argv:
            if not codes:
                raise SystemExit(f"{slug}: no codes")
            data = spec_yaml(slug, codes, start + i)
            text = "# Generated by scripts/gen_max_categories.py (2026-12-21). Edit the generator, not this file.\n"
            text += yaml.safe_dump(data, sort_keys=False, allow_unicode=True, width=110)
            (CAT_DIR / f"{slug}.yaml").write_text(text, encoding="utf-8")
    print(f"generated total {grand:,}")


if __name__ == "__main__":
    main()
