# ruff: noqa: E501  (state-name tables and SQL strings)
"""Fresh hiring signal from the Adzuna jobs API ($0 free tier, attribution "Jobs by Adzuna").

fetch  -> job_postings (receptionist / front desk / front office ads, US, CA, GB, AU, newest first)
match  -> a posting's company name matched to exactly one business in the same state/province (else city)
apply  -> `hiring_job_post` signal + an evidence reason (the ad's title, date and link) for postings
          within ACTIVE_DAYS; flag `hiring_fresh` (top priority) within FRESH_DAYS.

Keys: LEADS_ADZUNA_APP_ID / LEADS_ADZUNA_APP_KEY (env only, never in git). Adzuna takes them as query
parameters. Polite: one request at a time, DELAY_S apart, a hard page cap per country.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.parse
import urllib.request
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg

from leads_engine.universe import normalize as nz

API = "https://api.adzuna.com/v1/api/jobs/{country}/search/{page}"
COUNTRIES = ("us", "ca", "gb", "au")
QUERY = "receptionist front desk front office"  # what_or: any of these words
TITLE_RX = re.compile(r"\b(?:receptionist|front[ -]desk|front[ -]office)\b", re.I)
# Staffing agencies post on behalf of unnamed clients: the company isn't the employer.
STAFFING_RX = re.compile(
    r"\b(?:staffing|recruit\w*|talent|temps?|employment|personnel|robert half|adecco|aerotek|"
    r"randstad|kelly services|manpower|insight global|spherion|appleone|express employment|"
    r"hays|reed|michael page|indeed|careerbuilder|ziprecruiter|jobot)\b",
    re.I,
)
ACTIVE_DAYS = 45
FRESH_DAYS = 14
DELAY_S = 2.0
SIGNAL = "hiring_job_post"
SOURCE_VERSION = "adzuna-v1"

US_STATE_NAMES = {
    "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR", "california": "CA",
    "colorado": "CO", "connecticut": "CT", "delaware": "DE", "district of columbia": "DC",
    "florida": "FL", "georgia": "GA", "hawaii": "HI", "idaho": "ID", "illinois": "IL", "indiana": "IN",
    "iowa": "IA", "kansas": "KS", "kentucky": "KY", "louisiana": "LA", "maine": "ME", "maryland": "MD",
    "massachusetts": "MA", "michigan": "MI", "minnesota": "MN", "mississippi": "MS", "missouri": "MO",
    "montana": "MT", "nebraska": "NE", "nevada": "NV", "new hampshire": "NH", "new jersey": "NJ",
    "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", "ohio": "OH",
    "oklahoma": "OK", "oregon": "OR", "pennsylvania": "PA", "rhode island": "RI",
    "south carolina": "SC", "south dakota": "SD", "tennessee": "TN", "texas": "TX", "utah": "UT",
    "vermont": "VT", "virginia": "VA", "washington": "WA", "west virginia": "WV", "wisconsin": "WI",
    "wyoming": "WY",
}  # fmt: skip
CA_PROVINCE_NAMES = {
    "alberta": "AB", "british columbia": "BC", "manitoba": "MB", "new brunswick": "NB",
    "newfoundland and labrador": "NL", "nova scotia": "NS", "northwest territories": "NT",
    "nunavut": "NU", "ontario": "ON", "prince edward island": "PE", "quebec": "QC", "québec": "QC",
    "saskatchewan": "SK", "yukon": "YT",
}  # fmt: skip


@dataclass(frozen=True)
class Posting:
    id: str
    country: str
    title: str
    company: str | None
    area: tuple[str, ...]
    posted_at: datetime
    redirect_url: str

    @property
    def state(self) -> str | None:
        names = US_STATE_NAMES if self.country == "US" else CA_PROVINCE_NAMES
        for a in self.area[1:]:
            if code := names.get(a.strip().lower()):
                return code
        return None

    @property
    def city(self) -> str | None:
        return nz.clean_city(self.area[-1]) if len(self.area) >= 3 else None


def parse(payload: dict[str, Any], country: str) -> list[Posting]:
    """Adzuna search JSON -> postings we can use (right title, a named employer, not an agency)."""
    out: list[Posting] = []
    for r in payload.get("results", []):
        title = " ".join(str(r.get("title") or "").split())
        company = ((r.get("company") or {}).get("display_name") or "").strip() or None
        if not TITLE_RX.search(title) or not company or STAFFING_RX.search(company):
            continue
        try:
            posted = datetime.fromisoformat(str(r["created"]).replace("Z", "+00:00"))
        except (KeyError, ValueError):
            continue
        out.append(
            Posting(
                id=f"adzuna:{country.lower()}:{r['id']}",
                country=country.upper(),
                title=title,
                company=company,
                area=tuple((r.get("location") or {}).get("area") or ()),
                posted_at=posted,
                redirect_url=str(r.get("redirect_url") or ""),
            )
        )
    return out


def fetch(
    country: str, app_id: str, app_key: str, max_pages: int = 20, max_days_old: int = ACTIVE_DAYS
) -> Iterable[Posting]:
    """Newest first; stops early when a page comes back empty."""
    for page in range(1, max_pages + 1):
        q = urllib.parse.urlencode({
            "app_id": app_id, "app_key": app_key, "results_per_page": 50, "what_or": QUERY,
            "max_days_old": max_days_old, "sort_by": "date", "content-type": "application/json",
        })  # fmt: skip
        url = API.format(country=country.lower(), page=page) + "?" + q
        with urllib.request.urlopen(url, timeout=30) as resp:  # noqa: S310 (fixed https host)
            payload = json.load(resp)
        got = parse(payload, country)
        yield from got
        if not payload.get("results"):
            return
        time.sleep(DELAY_S)


def store(url: str, postings: Iterable[Posting]) -> int:
    n = 0
    with psycopg.connect(url) as conn:
        for p in postings:
            cur = conn.execute(
                "insert into job_postings (id, source, country, title, company, company_key, area,"
                " state, city, posted_at, redirect_url) values (%s,'adzuna',%s,%s,%s,%s,%s,%s,%s,%s,%s)"
                " on conflict (id) do nothing",
                (p.id, p.country, p.title, p.company, nz.name_key(p.company or ""), list(p.area),
                 p.state, p.city, p.posted_at, p.redirect_url),
            )  # fmt: skip
            n += cur.rowcount
    return n


def match(url: str) -> dict[str, int]:
    """Exact normalized company name in the same country + state; a tie is broken by city;
    still ambiguous or no state = not matched (precision over recall)."""
    counts = {"matched_state": 0, "matched_city": 0, "ambiguous": 0, "no_match": 0}
    with psycopg.connect(url) as conn:
        rows = conn.execute(
            "select id, country, company_key, state, city from job_postings"
            " where business_id is null and match_method is null"
        ).fetchall()
        for pid, country, key, state, city in rows:
            if not key or not state:
                conn.execute(
                    "update job_postings set match_method = 'no_state' where id = %s", (pid,)
                )
                counts["no_match"] += 1
                continue
            cands = conn.execute(
                "select id, city from businesses where country = %s and state = %s and name_key = %s",
                (country, state, key),
            ).fetchall()
            hit, method = None, None
            if len(cands) == 1:
                hit, method = cands[0][0], "name+state"
            elif len(cands) > 1 and city:
                same = [c for c in cands if (c[1] or "").lower() == city.lower()]
                if len(same) == 1:
                    hit, method = same[0][0], "name+city"
            if hit:
                conn.execute(
                    "update job_postings set business_id = %s, match_method = %s, matched_at = now()"
                    " where id = %s",
                    (hit, method, pid),
                )
                counts["matched_state" if method == "name+state" else "matched_city"] += 1
            else:
                conn.execute(
                    "update job_postings set match_method = %s where id = %s",
                    ("ambiguous" if cands else "no_business", pid),
                )
                counts["ambiguous" if cands else "no_match"] += 1
    return counts


def apply_signals(url: str, weight: float, now: datetime | None = None) -> dict[str, int]:
    """(Re)write the hiring_job_post signal + reason for every business with an active matched ad,
    remove it where the ad aged out, and set the hiring_fresh flag (top priority)."""
    now = now or datetime.now(UTC)
    active_since, fresh_since = now - timedelta(days=ACTIVE_DAYS), now - timedelta(days=FRESH_DAYS)
    with psycopg.connect(url) as conn, conn.transaction():
        conn.execute("delete from signals where signal = %s", (SIGNAL,))
        conn.execute("delete from reasons where stage = 'jobs'")
        conn.execute(
            "update businesses set flags = array_remove(flags, 'hiring_fresh')"
            " where 'hiring_fresh' = any(flags)"
        )
        latest = conn.execute(
            "select distinct on (business_id) business_id, title, posted_at, redirect_url"
            " from job_postings where business_id is not null and posted_at >= %s"
            " order by business_id, posted_at desc",
            (active_since,),
        ).fetchall()
        fresh = 0
        for bid, title, posted, link in latest:
            ev = f'Job ad (Jobs by Adzuna): "{title}", posted {posted:%Y-%m-%d}'
            conn.execute(
                "insert into signals (business_id, signal, value, count, evidence, source_url,"
                " extractor_version) values (%s, %s, true, 1, %s, %s, %s)",
                (bid, SIGNAL, ev, link, SOURCE_VERSION),
            )
            conn.execute(
                "insert into reasons (business_id, signal, dimension, evidence, source_url, weight,"
                " stage) values (%s, %s, 'pain', %s, %s, %s, 'jobs')",
                (bid, SIGNAL, ev, link, weight),
            )
            if posted >= fresh_since:
                conn.execute(
                    "update businesses set flags = array_append(flags, 'hiring_fresh') where id = %s",
                    (bid,),
                )
                fresh += 1
    return {"businesses_with_active_ad": len(latest), "fresh_within_14_days": fresh}


def keys() -> tuple[str, str]:
    app_id, app_key = os.environ.get("LEADS_ADZUNA_APP_ID"), os.environ.get("LEADS_ADZUNA_APP_KEY")
    if not app_id or not app_key:
        raise SystemExit(
            "set LEADS_ADZUNA_APP_ID and LEADS_ADZUNA_APP_KEY (free key: developer.adzuna.com)"
        )
    return app_id, app_key
