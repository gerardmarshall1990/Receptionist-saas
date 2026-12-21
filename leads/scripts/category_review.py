"""Max-database category set (owner, 2026-12-21): Overture taxonomy codes -> owner's groups.
Usage: python scripts/category_review.py <census codes csv: hierarchy,code,basic_category,n>"""

import collections
import csv
import sys

S = "services_and_business>"
H = "health_care"
L = "lifestyle_services>"
T = "travel_and_transportation>"
SR = "sports_and_recreation>sport_or_fitness_facility"
E = "education>"
F = "food_and_drink>"
# (group, include-prefixes, exclude-prefixes); first match wins, order matters.
RULES = [
    (
        "Cleaning",
        [
            S + "home_service>home_cleaning",
            S + "home_service>carpet_cleaning",
            S + "home_service>window_washing",
            S + "home_service>pressure_washing",
            S + "home_service>air_duct_cleaning_service",
            S + "home_service>pool_cleaning",
            S + "professional_service>cleaning_service",
            S + "home_service>chimney_service",
            S + "laundry_service>dry_cleaning",
        ],
        [],
    ),
    (
        "Moving and storage",
        [
            S + "home_service>mover",
            S + "home_service>junk_removal_and_hauling",
            S + "shipping_or_delivery_service>vehicle_shipping",
            S + "storage_facility",
            S + "rental_service>dumpster_rental",
        ],
        [S + "storage_facility>package_locker"],
    ),
    (
        "Home care and senior living",
        [
            H + ">medical_service>home_health_care",
            H + ">medical_service>hospice",
            S + "housing_or_property_service>senior_living_facility",
        ],
        [],
    ),
    (
        "Trades and home services",
        [
            S + "home_service",
            S + "building_or_construction_service",
            S + "technical_service>electronics_repair_shop",
            S + "technical_service>elevator_service",
            S + "technical_service>it_service_and_computer_repair",
            S + "technical_service>appliance",
            S + "industrial_facility_or_service>powder_coating_service",
            S + "security_service",
        ],
        [S + "home_service>recycling_center", S + "home_service>television_service_provider"],
    ),
    ("Veterinary", [L + "animal_or_pet_service>veterinary_care"], []),
    (
        "Health and medical",
        [H],
        [
            H + ">hospital",
            H + ">emergency_or_urgent_care_facility>emergency_department",
            H + ">emergency_or_urgent_care_facility>ambulance_or_ems_service",
            H + ">outpatient_care_facility>primary_care_or_general_clinic>public_health_clinic",
            H + ">medical_service>blood_and_plasma_donation_center",
            H + ">medical_service>medical_billing",
            H + ">medical_service>health_insurance_office",
            H + ">medical_service>medical_service_organization",
            H + ">medical_service>medical_cannabis",
            H + ">specialized_medical_facility>dialysis_clinic",
            H + ">outpatient_care_facility>diagnostics_imaging_or_lab_service>laboratory_testing",
            H + ">outpatient_care_facility>diagnostics_imaging_or_lab_service>pathology",
            "health_care>health_care",
        ],
    ),
    (
        "Beauty and wellness",
        [L + "personal_or_beauty_service", L + "wellness_service"],
        [L + "personal_or_beauty_service>shoe_repair"],
    ),
    (
        "Pet services",
        [L + "animal_or_pet_service"],
        [L + "animal_or_pet_service>animal_adoption_or_rescue"],
    ),
    ("Legal", [S + "legal_service"], []),
    (
        "Accounting, tax and finance",
        [
            S + "financial_service>accountant",
            S + "financial_service>tax_service",
            S + "professional_service>bookkeeper",
            S + "professional_service>payroll_service",
            S + "financial_service>financial_advising",
            S + "financial_service>credit_and_debt_counseling",
            S + "financial_service>broker>business_broker",
            S + "financial_service>appraisal_service",
        ],
        [],
    ),
    ("Insurance", [S + "financial_service>insurance_agency"], []),
    (
        "Mortgage",
        [
            S + "financial_service>mortgage_broker",
            S + "financial_service>installment_loans>mortgage_lender",
        ],
        [],
    ),
    (
        "Real estate and property management",
        [S + "real_estate_service"],
        [S + "real_estate_service>builder", S + "real_estate_service>mobile_home_dealer"],
    ),
    ("Auto", [T + "vehicle_service"], [T + "vehicle_service>aircraft_service"]),
    (
        "Restaurants and catering",
        [
            F + "restaurant",
            S + "event_or_party_service>caterer",
            L + "food_service",
            F + "casual_eatery>bakery",
            F + "casual_eatery>delicatessen",
            F + "casual_eatery>diner",
            F + "casual_eatery>gastropub",
            F + "casual_eatery>tapas_bar",
            F + "casual_eatery>dessert_shop>cupcake_shop",
        ],
        [],
    ),
    (
        "Events and venues",
        [
            S + "event_or_party_service",
            "arts_and_entertainment>event_venue",
            S + "media_service>photography_service",
            F + "alcoholic_beverage_venue>winery",
            F + "alcoholic_beverage_venue>brewery",
            F + "alcoholic_beverage_venue>distillery",
            "arts_and_entertainment>festival_venue",
        ],
        ["arts_and_entertainment>event_venue>auditorium"],
    ),
    (
        "Childcare",
        [
            S + "family_service>child_care_and_day_care",
            E + "place_of_learning>school>preschool",
            E + "educational_service>after_school_program",
            E + "educational_facility>educational_camp",
        ],
        [],
    ),
    (
        "Education and tutoring",
        [E + "educational_service", E + "place_of_learning>specialty_school"],
        [
            E + "place_of_learning>specialty_school>medical_school",
            E + "place_of_learning>specialty_school>nursing_school",
            E + "place_of_learning>specialty_school>vocational_and_technical_school",
        ],
    ),
    (
        "Fitness studios",
        [
            SR + ">gym",
            SR + ">fitness_studio",
            SR + ">fitness_trainer",
            SR + ">dance_studio",
            SR + ">boxing_class",
            SR + ">gymnastics_center",
            SR + ">martial_arts",
            SR + ">swimming_pool>swimming_instructor",
            SR + ">golf_instructor",
            SR + ">climbing",
            SR + ">horse_riding",
            SR + ">horseback_riding_service",
            SR + ">cycling_studio",
            SR + ">barre",
        ],
        [],
    ),
    ("Funeral homes", [S + "family_service>funeral_service"], []),
]


def group(h):
    for g, inc, exc in RULES:
        if any(h == p or h.startswith(p + ">") for p in inc) and not any(
            h == p or h.startswith(p + ">") for p in exc
        ):
            return g
    return None


if __name__ == "__main__":
    with open(sys.argv[1]) as fh:
        rows = list(csv.DictReader(fh))
    by = collections.defaultdict(list)
    for r in rows:
        g = group(r["hierarchy"] or "")
        if g:
            by[g].append((int(r["n"]), r["code"], r["hierarchy"]))
    tot = 0
    for g, _, _ in RULES:
        n = sum(x[0] for x in by[g])
        tot += n
        print(f"{n:>10,}  {len(by[g]):>4} codes  {g}")
    print(f"{tot:>10,}  total")
