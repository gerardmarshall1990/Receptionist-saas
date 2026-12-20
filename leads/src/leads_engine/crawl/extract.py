"""Rule-based signals from a crawled site (spec section 4). Pure: no network, no DB.

Every positive signal carries a quoted snippet and the URL of the page it came
from. "Absence" signals (no online booking, no chat) record which pages were
checked, so "not found" is auditable and distinguishable from "not crawled".
Nothing is inferred beyond the rule that fired.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

import phonenumbers

from leads_engine.config_loader import AppConfig, CategoryConfig
from leads_engine.crawl.compact import signature_in
from leads_engine.crawl.html import Page, _host
from leads_engine.universe import normalize as nz

# v4: competitor context ignored, a form = online channel, franchise wording must be about them.
# v5: "leave your name and number below" (a web form) is not voicemail.
# v6: price must follow its keyword; business-left voicemail ignored.
# v7: page text keeps element boundaries; text emails must end on a real TLD and must not
#     start with glued phone/ZIP digits (dropped, never repaired).
# v8: law/roofing/electrical/auto sample: "line answered 24 hours" = live answer; reviews about other
#     attorneys/firms; "email or call" and "submit your inquiry" are other channels; clients' "family-owned".
# v9: second law sample: "call answering 24/7" = coverage; 911 / public emergency services / hotlines;
#     intake-form voicemail questions; "you can also fill out"; owner wording about clients or practice areas.
# v10: name_not_on_site flag (listing name absent although the phone matches: e.g. an attorney's listing on
#      another firm's site); "say if it is safe to leave a voicemail" is a form field.
# v11: roofing sample: "$75K losses" is not a price (no K/M amounts); "500+ service trucks" / "250 technicians"
#      is a large company (chain signal), like "N locations nationwide".
# v12: second roofing sample: "our locations" alone is usually a service-area heading; online tools "day or night";
#      "if emergency repairs are needed"; supplier comparison tables; "leave your name and number" must be
#      about a voicemail/tone; loans / project sizes are not prices.
# v13: word signatures ("text us", "webchat") match whole words only: "text us" matched "body text use the full
#      column" in CSS and marked sites as having a chat widget.
# v14: electrical sample: "multiple locations" needs serving context (not "Multiple locations? Explore
#      enterprise" or a 3-way switch "from multiple locations"); "speak with our customer service reps" isn't
#      a job; a review's "someone call to set up appointment" isn't phone-only booking; "bill went from $320".
EXTRACTOR_VERSION = "stage2-v21"
SNIPPET = 300


@dataclass
class Hit:
    value: bool
    evidence: str
    url: str | None
    count: int | None = None


@dataclass
class Extraction:
    signals: dict[str, Hit] = field(default_factory=dict)
    phones: list[str] = field(default_factory=list)  # E.164 found on the site
    # The site's own main number, adopted when the listing has none or its number isn't on the site.
    site_main_phone: str | None = None
    emails: list[tuple[str, str]] = field(default_factory=list)  # (email, source_url)
    flags: list[str] = field(default_factory=list)


def _rx(*patterns: str) -> re.Pattern[str]:
    return re.compile("|".join(f"(?:{p})" for p in patterns), re.I)


# Callers hit voicemail / a machine / busy lines. NOT web-form labels ("Leave us a message ... Submit"):
# v1 matched those and was ~15% precise on review.
LEAVE_MESSAGE = _rx(
    r"leave (?:us )?a voice ?mail", r"(?:practice|office|our|the office) voice ?mail",
    r"listen to (?:the|our) voice ?mail", r"left (?:an? )?(?:after[- ]hours? )?voice ?mail",
    r"voice ?mail (?:after hours|for after[- ]hours)", r"after[- ]hours voice ?mail", r"answering machine",
    r"leave (?:us )?a message (?:after the (?:tone|beep)|on (?:our|the) (?:voice ?mail|machine))",
    # Only when it's about the phone ("...on voice mail", "...after the tone"); alone it's usually a web form.
    r"leave your name and (?:phone )?number (?:on|at|after) (?:the |our )?(?:voice ?mail|tone|beep|machine)",
    r"(?:all|our|the) (?:phone )?lines are (?:busy|tied up)",
    r"if (?:we(?:'|\u2019)?re|we are|no one is) (?:unable to answer|out on (?:a )?(?:job|call)|on another call|"
    r"busy with (?:a )?customers?|not available)",
    r"if we (?:miss|can(?:'|\u2019)?t (?:get to|answer)|cannot answer|don(?:'|\u2019)?t answer) your call",
)  # fmt: skip
# Reviews that talk about OTHER businesses ("unlike 2 other plumbers I called ...").
COMPETITOR = _rx(
    r"\b(?:last|other|another|previous|prior|many|several|multiple)\s+(?:company|companies|plumbers?|dentists?|suppliers?|"
    r"contractors?|hvac (?:company|companies)|providers?|offices?|businesses|attorneys?|lawyers?|law firms?|"
    r"firms?|electricians?|roofers?|roofing companies|mechanics?|shops?|garages?|locksmiths?|"
    r"towing companies|exterminators?|vets?|clinics?)",
    # v18: "A ton of guys advertise 24-hour emergency service ... they have an answering machine".
    r"\b(?:a ton of|a lot of|lots of|most|many) (?:guys|companies|locksmiths|shops|outfits)\b",
    r"\bunlike\b",
    # Praise for a human answering, set against voicemail in general.
    r"world of (?:automation|answering machines|voice ?mail|robots|phone trees)",
)
# Another online channel next to the "call us" line: not phone-only.
ONLINE_FORM = _rx(
    r"fill out (?:the|our|a|this) (?:contact |online |appointment |request )?form",
    r"(?:can|may) also fill out",
    r"form below",
    r"request (?:it )?online",
    r"book online",
    r"(?:email|e-mail) us",
    r"(?:email|e-mail) or call",
    r"call or (?:email|e-mail)",
    r"submit (?:your|a|an) (?:legal |case |online )?(?:inquiry|request|question|case)",
)
# Boilerplate that mentions voicemail without saying callers end up there.
LEAVE_MESSAGE_NOT = _rx(
    # A web form, not a phone line: "leave your name and number below", "Submit".
    r"\bbelow\b",
    # The business called the customer ("Doctor called next day... he left a voice mail").
    r"\b(?:he|she|they|doctor|dr\.?|office|staff) left (?:me |us )?(?:a )?voice ?mail",
    # v18: a customer review ("I left a voicemail during off hours", "I would leave a voicemail").
    r"\bI (?:would |will |had to |just |then )?(?:leave|left) (?:a |him a |them a )?(?:voice ?mail|message)",
    r"\bform\b",
    r"\bsubmit\b",
    r"automatic (?:telephone|phone) dialing",
    r"consent",
    r"reminders?",
    r"many practices",
    r"your regular dentist",
    # Intake-form questions: "May we leave a voicemail? Yes / No".
    r"may we leave",
    r"safe to leave",
    r"\bsay if\b",
    r"\bok(?:ay)?\b[^.?]{0,40}\bto leave",
    r"choose an option",
    r"\byes\W+no\b",
)
LEAVE_MESSAGE_GUARD = _rx(LEAVE_MESSAGE_NOT.pattern, COMPETITOR.pattern)

# Must read as a claim about their service, not "your AC runs 24/7" or "avoid emergency repairs".
EMERGENCY = _rx(
    r"(?:available|open|on call|service|services|emergenc\w+|answer\w*|respon\w+|here for you|call(?: us)?)\W{0,25}24 ?[/-] ?7",
    r"24 ?[/-] ?7\W{0,25}(?:emergenc\w+|service|availab\w+|support|response|repairs?|plumb\w*|hvac|ac\b|dentist\w*)",
    r"24 hours? a day", r"24[- ]hours? (?:emergency|service|response)",
    # Not public services: "call emergency services", "connected to the emergency services".
    r"(?<!call )(?<!dial )(?<!the )emergency (?:service|services|repairs?|calls?|appointments?|plumb\w*|dentist\w*|dental care|response"
    # v16 niches. Not "emergency vet": vet sites mostly refer owners to ANOTHER emergency hospital.
    r"|locksmith\w*|lock ?outs?|towing|tow|roadside|drain\w*|septic|pest\w*|garage doors?|spring repairs?"
    # v21 Tier 2: property managers' after-hours tenant line.
    r"|maintenance(?: requests?| line| calls?)?)",
    r"24 ?[/-] ?7\W{0,25}(?:locksmith\w*|lock ?outs?|towing|tow|roadside|wrecker|septic|drain\w*|pest\w*|garage doors?)",
    r"same[- ]day emergenc\w+", r"around the clock", r"round[- ]the[- ]clock", r"day or night",
)  # fmt: skip
EMERGENCY_NOT = _rx(
    r"(?:avoid|prevent|reduce|reducing|costly|expensive|minimi[sz]e)\W+(?:\w+\W+){0,3}$",
    r"(?:running|working|runs|works)\W+$",
    r"(?:fire|police|medical|county|city)\W+(?:and|&)?\W*$",  # "Fire and Emergency Services"
    r"\b(?:911|caseworkers?|hotlines?|crisis line)\b\W+(?:\w+\W+){0,12}$",
    r"\b(?:online|computer|website|app)\b\W+(?:\w+\W+){0,3}$",  # "start from your phone or computer, day or night"
    r"\b(?:if|whether)\W+$",  # "determine if emergency repairs are needed"
    # v17: third-party lines ("ASPCA Animal Poison Control Center available 24 hours") and care
    # descriptions in reviews ("hands-on, round-the-clock, fully staffed care").
    r"\b(?:poison control|aspca|hotline)\b\W+(?:\w+\W+){0,6}$",
    r"\b(?:hands-on|fully staffed|nursing|in-home care)\W+(?:\w+\W+){0,2}$",
    # "While we do not offer 24/7 service calls"; FAQ "Do you offer after-hours or emergency service? No."
    # v19: "we are not fully equipped to offer emergency services" (5 words in between).
    r"\b(?:not|never|don't|doesn't|cannot|can't)\W+(?:\w+\W+){0,5}$",
    r"\b(?:do|does|can)\s+(?:you|we|they)\W+(?:\w+\W+){0,4}$",
)
# The business already has someone (or something) answering: no 24/7 pain claim then.
COVERAGE = _rx(
    r"live answer\w*", r"call answering", r"answered 24 ?/ ?7", r"answered 24 hours", r"(?:line|lines|phones?) (?:is|are) answered", r"(?:a )?real (?:person|human|plumber|technician|tech) (?:always )?answers",
    r"live person answers", r"we always answer", r"live operators?", r"live dispatch\w*",
    # v17 (tier1 pilot): "Calls are monitored 24 hours a day", "Our phone line is available 24 hours".
    r"calls are monitored", r"phone lines? (?:is|are) (?:available|open|staffed) 24",
    r"dispatchers? (?:are )?available 24", r"answers? (?:all|every|our) (?:phone )?calls", r"person to person",
    r"someone (?:from our team )?(?:always )?answers", r"when you call(?: us)?, we answer",
    r"calls? (?:reach|go (?:straight |directly )?to) (?:a|an|our) (?:technician|tech|plumber|person|human|owner)",
    r"we answer the phone",
)  # fmt: skip
ANSWERING = _rx(
    r"answering service",
    r"virtual receptionist",
    r"ai receptionist",
    r"ai phone (?:agent|assistant)",
)
LIMITED_HOURS = _rx(
    r"closed (?:on )?(?:saturdays?|sundays?|weekends?)", r"(?:sat|sun)(?:urday|day)?s?\s*[:\-\u2013]?\s*closed",
    r"closed (?:for|during) lunch", r"by appointment only", r"closed (?:on )?(?:fridays?|mondays?)",
)  # fmt: skip
PHONE_ONLY = _rx(
    r"call (?:us )?(?:today |now )?(?:to|for) (?:schedule|book|make|set up|request)(?: an| your| a)? "
    r"(?:appointment|service|estimate|consultation|visit)",
    r"call (?:us )?(?:today |now )?for (?:an |your |a )?(?:appointment|estimate|consultation)",
    r"to (?:schedule|book|make) an appointment,? (?:please )?call", r"please call to schedule",
)  # fmt: skip
HIRING_CONTEXT = _rx(
    r"now hiring", r"we(?:'|\u2019)?re hiring", r"we are hiring", r"join our team", r"career opportunit\w+",
    r"job openings?", r"open positions?", r"employment opportunit\w+", r"apply (?:now|today)",
    r"accepting applications",
)  # fmt: skip
FRONT_DESK_ROLES = _rx(
    r"receptionists?\b", r"front desk", r"front office", r"dispatchers?\b", r"dispatch (?:position|role|job)",
    r"customer service rep(?:resentative)?s?\b", r"customer service (?:position|role|job|team member)",
    r"call center (?:agent|rep)", r"scheduling coordinator", r"patient coordinator", r"office assistant",
    r"customer service, dispatch",
)  # fmt: skip
# Someone else making the call (a review): "Brian said he would have someone call to set up appointment".
PHONE_ONLY_NOT = _rx(r"\b(?:someone|he|she|they|would)\b\W+(?:\w+\W+){0,2}$")
# The existing team, not a job opening: "Speak with our helpful customer service reps".
ROLE_NOT = _rx(r"\b(?:speak|talk|chat)\s+(?:with|to)\s+(?:our|one of our)\b\W+(?:\w+\W+){0,2}$")
NEGATION = re.compile(
    r"(?:\b(?:no|not|never|without|rather than|instead of)\b|\w+n(?:'|\u2019)t\b)[^.!?]{0,60}$",
    re.I,
)
OWNER_OPERATED = _rx(
    r"family[- ]owned", r"locally[- ]owned", r"owner[- ]operated", r"family[- ]operated", r"owner and operator",
)  # fmt: skip
# About their clients, not them: "our clients range from family-owned businesses to ...".
OWNER_NOT = _rx(
    r"(?:clients?|customers?|serve|serving|work with|help)\W+(?:\w+\W+){0,3}$",
    # Other people's businesses or a practice-area list: "involving family owned businesses", "Business Owner and Operator".
    r"\b(?:involving|including|for|of|with|like|such as)\W+(?:\w+\W+){0,1}$",
    r"\bbusiness\W+$",
)
# "Independently owned and operated" is the standard FRANCHISE disclaimer, not independence.
FRANCHISE = _rx(
    r"(?:each|every) (?:franchise|location|office) is independently owned",
    r"independently owned and operated franchise",
    r"(?:our|this|each|every) franchise (?:location|owner)s?\b", r"\d+\+? franchise locations",
    r"locally owned (?:and operated )?franchise",
    # Scale that only chains/distributors have ("joining over 200 locations nationwide").
    r"(?:over |more than )?\d{2,}\+? (?:locations|offices|branches) (?:nationwide|across (?:the )?(?:us|u\.s\.|country|america))",
    # Size no small business has: "500+ service trucks", "250 technicians".
    r"(?:over |more than )?[1-9]\d{2,}\+?\s+(?:service )?(?:trucks|vans|vehicles|technicians|employees|team members)",
)  # fmt: skip
PRICING = _rx(
    # The price must follow the keyword directly ("from $99", "starting at just $150"); v5 allowed 20
    # characters in between and matched stories ("...from that job funded a $500 van").
    r"(?:starting at|starts at|from|only|just|flat[- ]rate|special|coupon|price)[\s:]{0,3}(?:just |only )?\$\s?\d{2,5}(?![\d,]|\s?[kKmM]\b)",
    r"\$\s?\d{2,5}(?:\.\d\d)?\s*(?:off|special|flat rate|service call|diagnostic|exam|cleaning)",
)  # fmt: skip
# Money that isn't a price for their service: "loans available from $500", "project sizes range from $500".
PRICING_NOT = _rx(
    r"\b(?:loans?|financing|project sizes?|claims?|losses|budgets?)\b\W+(?:\w+\W+){0,4}$",
    r"\b(?:went|bills?|dropped|reduced|saved?)\b\W+(?:\w+\W+){0,4}$",  # "my power bill went from $320"
)
# v16: the practice says it wants new patients/clients (dental, chiro, ortho, vet). A value/intent
# signal, scored at weight 0 until it grades >= 90% precise.
NEW_PATIENTS = _rx(
    r"(?:accepting|welcom\w*|now taking|taking) new (?:patients|clients)",
    r"new (?:patients|clients) (?:are )?(?:always )?welcome",
    # Not "New Patient Form" / "New Client Forms": a navigation link, not a welcome (v17).
    r"new (?:patient|client) (?:special|offer|exam|appointments?)",
)
NEW_PATIENTS_NOT = _rx(r"\b(?:not|no longer|isn't|aren't|unable to)\b\W+(?:\w+\W+){0,3}$")

MULTI_LOCATION = _rx(
    # "Our Locations" alone is mostly a service-area heading: require a count or addresses after it.
    r"our (?:two|three|four|five|\d+) (?:convenient )?locations",
    r"\blocations:\s*\d+ ",
    r"(?:two|three|four|five|\d+) (?:convenient )?locations",
    r"\b(?:our|with|have|has|from our)\s+multiple locations",
    r"multiple locations (?:to serve|serving|across|throughout)",
)
# A franchise or warranty network, not the shop: "warranty honored at over 13,000 locations".
MULTI_LOCATION_NOT = _rx(
    r"\b(?:honou?red|valid|accepted|good|redeemable)\s+at\s+(?:over\s+|more than\s+|any of\s+)?[\d,]*$",
    r"\b(?:nationwide|across the country)\W+(?:\w+\W+){0,3}[\d,]*$",
)

# Whole token only: no letters glued on either side ("info@x.comoffice" does not match).
_EMAIL_RE = re.compile(
    r"(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}(?![A-Za-z0-9-])"
)
# A phone tail or ZIP glued to the front of a text email: "664-2498info@", "60007emailinfo@".
_GLUED_PREFIX = re.compile(r"^(?:[\d().+ -]*\d{3}[-.]\d{4}|\d{5,}[a-z])")
_JUNK_EMAIL_DOMAINS = (
    "example.com", "domain.com", "email.com", "yourdomain.com", "yoursite.com", "sentry.io",
    "wixpress.com", "sentry-next.wixpress.com", "godaddy.com", "mysite.com", "test.com",
)  # fmt: skip
_IMAGE_SUFFIX = re.compile(r"\.(png|jpe?g|gif|webp|svg)$", re.I)


def snippet(text: str, start: int, end: int, width: int = SNIPPET) -> str:
    """The sentence-ish window around a match, trimmed to whole words."""
    pad = max(0, (width - (end - start)) // 2)
    a, b = max(0, start - pad), min(len(text), end + pad)
    while a > 0 and not text[a - 1].isspace() and start - a < pad + 20:
        a -= 1
    while b < len(text) and not text[b].isspace() and b - end < pad + 20:
        b += 1
    out = text[a:b].strip()
    return ("…" if a > 0 else "") + out[:width] + ("…" if b < len(text) else "")


def _negated(text: str, start: int) -> bool:
    """'No answering service', 'you will never talk to an answering service', 'rather than ...'."""
    return bool(NEGATION.search(text[max(0, start - 80) : start]))


def _first(
    rx: re.Pattern[str],
    pages: list[Page],
    *,
    skip_negated: bool = False,
    not_before: re.Pattern[str] | None = None,
    not_near: re.Pattern[str] | None = None,
) -> Hit | None:
    """First match that passes the guards (negation, excluded left context, excluded
    words within ~120 characters either side)."""
    for p in pages:
        for m in rx.finditer(p.text):
            if skip_negated and _negated(p.text, m.start()):
                continue
            if not_before and not_before.search(p.text[max(0, m.start() - 40) : m.start()]):
                continue
            if not_near and not_near.search(p.text[max(0, m.start() - 120) : m.end() + 120]):
                continue
            return Hit(True, snippet(p.text, m.start(), m.end()), p.url)
    return None


def _any_negated(rx: re.Pattern[str], pages: list[Page]) -> Hit | None:
    for p in pages:
        for m in rx.finditer(p.text):
            if _negated(p.text, m.start()):
                return Hit(True, snippet(p.text, m.start(), m.end()), p.url)
    return None


def _signature(sigs: list[str], pages: list[Page]) -> tuple[str, str] | None:
    for p in pages:
        for s in sigs:
            if signature_in(s, p.raw_lower):
                return s, p.url
    return None


def _site_phones(pages: list[Page], region: str = "US") -> list[str]:
    found: list[str] = []
    for p in pages:
        candidates = list(p.tel)
        candidates += [
            m.raw_string for m in phonenumbers.PhoneNumberMatcher(p.text[:200_000], region)
        ]
        for raw in candidates:
            ph = nz.normalize_phone(raw, region)
            if ph and ph.e164 and ph.e164 not in found:
                found.append(ph.e164)
    return found


# v20: words that say what a business does or where, not who it is. A website's number is adopted
# only when the name's distinctive words (not these) are on the site and one is in its domain or
# title (precision sample: "Jd Lawyers" matched another firm's site through "lawyers").
_TRADE_WORDS = frozenset(
    [
        "law",
        "lawyer",
        "lawyers",
        "legal",
        "attorney",
        "attorneys",
        "counsel",
        "firm",
        "llp",
        "immigration",
        "immigrant",
        "consultant",
        "consultants",
        "consulting",
        "paralegal",
        "notary",
        "estate",
        "estates",
        "probate",
        "wills",
        "trust",
        "trusts",
        "bankruptcy",
        "family",
        "injury",
        "criminal",
        "defence",
        "defense",
        "roofing",
        "roofer",
        "roofers",
        "restoration",
        "mold",
        "water",
        "fire",
        "damage",
        "plumbing",
        "plumber",
        "plumbers",
        "drain",
        "drains",
        "heating",
        "cooling",
        "hvac",
        "electric",
        "electrical",
        "electrician",
        "electricians",
        "dental",
        "dentist",
        "dentists",
        "dentistry",
        "orthodontics",
        "orthodontist",
        "smile",
        "smiles",
        "teeth",
        "auto",
        "autos",
        "automotive",
        "repair",
        "repairs",
        "collision",
        "body",
        "tire",
        "tires",
        "lube",
        "garage",
        "doors",
        "door",
        "locksmith",
        "locksmiths",
        "lock",
        "locks",
        "keys",
        "towing",
        "tow",
        "septic",
        "pest",
        "pests",
        "control",
        "chiropractic",
        "chiropractor",
        "chiro",
        "wellness",
        "health",
        "veterinary",
        "veterinarian",
        "animal",
        "animals",
        "hospital",
        "clinic",
        "pets",
        "services",
        "service",
        "company",
        "group",
        "associates",
        "partners",
        "solutions",
        "centre",
        "center",
        "canada",
        "canadian",
        "ontario",
        "quebec",
        "alberta",
        "toronto",
        "vancouver",
        "calgary",
        "edmonton",
        "montreal",
        "ottawa",
        "limited",
        "corp",
        "corporation",
        "incorporated",
        "home",
        "homes",
        "professional",
        "professionals",
        "expert",
        "experts",
        "best",
        "quality",
        "express",
        "premier",
        "first",
    ]
)


def _strong_name_match(name_key: str, pages: list[Page]) -> bool:
    words = [
        w
        for w in name_key.split()
        if len(w) >= 4 and w not in nz._GENERIC_WORDS and w not in _TRADE_WORDS
    ]
    if not words:
        return False
    text = re.sub(r"['\u2019`]", "", " ".join((p.title + " " + p.text).lower() for p in pages))
    if not all(re.search(rf"\b{re.escape(w)}\b", text) for w in words):
        return False
    host = _host(pages[0].url)
    title = re.sub(r"['\u2019`]", "", pages[0].title.lower())
    return any(w in host or w in title for w in words)


_FAX_BEFORE = re.compile(r"\b(?:fax|facsimile|f)\s*[:.#-]?\s*$", re.I)
MAX_HOME_NUMBERS = (
    3  # more distinct numbers on the homepage reads as a directory or multi-site page
)


def _site_main_phone(pages: list[Page], region: str = "US") -> str | None:
    """The business's own main number: on the homepage (click-to-call link, or text on 2+ pages),
    not labelled fax, usable (valid, not toll-free/premium, not suspicious, in-country). None when
    the homepage shows more than MAX_HOME_NUMBERS numbers or no number qualifies."""
    if not pages:
        return None

    def numbers(p: Page) -> tuple[set[str], set[str]]:
        tel = {ph.e164 for raw in p.tel if (ph := nz.normalize_phone(raw, region)) and ph.e164}
        text: set[str] = set()
        for m in phonenumbers.PhoneNumberMatcher(p.text[:200_000], region):
            if _FAX_BEFORE.search(p.text[max(0, m.start - 14) : m.start]):
                continue
            if (ph := nz.normalize_phone(m.raw_string, region)) and ph.e164:
                text.add(ph.e164)
        return tel, text

    per_page = [numbers(p) for p in pages]
    home_tel, home_text = per_page[0]
    home = home_tel | home_text
    if not home or len(home) > MAX_HOME_NUMBERS:
        return None
    on_pages = {n: sum(1 for t, x in per_page if n in t or n in x) for n in home}
    fax = {
        ph.e164
        for p in pages
        for m in phonenumbers.PhoneNumberMatcher(p.text[:200_000], region)
        if _FAX_BEFORE.search(p.text[max(0, m.start - 14) : m.start])
        and (ph := nz.normalize_phone(m.raw_string, region))
        and ph.e164
    }
    ok = [
        n
        for n in home
        if n not in fax
        and (n in home_tel or on_pages[n] >= 2)
        and (ph := nz.normalize_phone(n, region))
        and ph.usable
        and not any(f.startswith("foreign:") for f in ph.flags)
    ]
    if not ok:
        return None
    # Most pages first, then a click-to-call link, then the lowest number for a stable choice.
    return sorted(ok, key=lambda n: (-on_pages[n], n not in home_tel, n))[0]


def _plausible_text_email(e: str) -> bool:
    """Emails read from page text (mailto links are trusted as written)."""
    local, _, dom = e.lower().rpartition("@")
    return nz.has_public_suffix(dom) and not _GLUED_PREFIX.search(local)


def _site_emails(pages: list[Page]) -> list[tuple[str, str]]:
    out: dict[str, str] = {}
    for p in pages:
        text_found = [e for e in _EMAIL_RE.findall(p.text) if _plausible_text_email(e)]
        for raw in [*p.mailto, *text_found]:
            e = raw.strip().strip(".,;:").lower()
            dom = e.rpartition("@")[2]
            if not e or _IMAGE_SUFFIX.search(e) or dom.endswith(_JUNK_EMAIL_DOMAINS):
                continue
            out.setdefault(e, p.url)
    return list(out.items())


def _checked(pages: list[Page]) -> str:
    return "Checked " + ", ".join(p.url for p in pages)


def extract(pages: list[Page], business: dict[str, Any], cfg: AppConfig) -> Extraction:
    """Signals for one business from its site's pages (home first)."""
    ex = Extraction()
    if not pages:
        return ex
    cat: CategoryConfig | None = cfg.categories.get(business.get("category", ""))
    crawl = cfg.crawl
    sig = ex.signals
    home = pages[0]
    sig["website_works"] = Hit(True, f"Homepage loaded: {home.title or home.url}", home.url)

    # --- disqualifiers -----------------------------------------------------
    vendor = _signature([v for v in cfg.global_.answering_vendor_patterns], pages)
    negative = (
        _first(
            re.compile("|".join(re.escape(k) for k in cat.negative_keywords), re.I),
            pages,
            skip_negated=True,
        )
        if cat
        else None
    )
    answering = _first(ANSWERING, pages, skip_negated=True, not_near=COMPETITOR)
    # "No answering service: the owner answers every call" is the opposite of a disqualifier,
    # but it is a real caution: they sell on live answering.
    if _any_negated(ANSWERING, pages) or _first(COVERAGE, pages):
        ex.flags.append("promises_live_answer")
    if vendor:
        sig["uses_answering_service"] = Hit(True, f"Site references {vendor[0]}", vendor[1])
    elif hit := (negative or answering):
        sig["uses_answering_service"] = hit
    if franchise := _first(FRANCHISE, pages):
        sig["is_chain"] = franchise

    # --- pain --------------------------------------------------------------
    if h := _first(LEAVE_MESSAGE, pages, skip_negated=True, not_near=LEAVE_MESSAGE_GUARD):
        sig["leave_message_text"] = h
    coverage = _first(COVERAGE, pages)
    emergency = _first(EMERGENCY, pages, not_before=EMERGENCY_NOT)
    if emergency and not coverage and "uses_answering_service" not in sig:
        sig["emergency_247_claim"] = emergency
    if h := _first(LIMITED_HOURS, pages):
        sig["limited_hours_text"] = h

    booking = _signature(crawl.booking_signatures, pages)
    sig["no_online_booking"] = (
        Hit(False, f"Online booking found: {booking[0]}", booking[1])
        if booking
        else Hit(True, _checked(pages) + ": no online booking widget or link found", home.url)
    )
    chat = _signature(crawl.chat_signatures, pages)
    sig["no_chat_widget"] = (
        Hit(False, f"Chat/text widget found: {chat[0]}", chat[1])
        if chat
        else Hit(True, _checked(pages) + ": no chat or text widget found", home.url)
    )
    if not booking and (
        h := _first(PHONE_ONLY, pages, not_near=ONLINE_FORM, not_before=PHONE_ONLY_NOT)
    ):
        sig["phone_only_booking"] = h

    # The role must sit close to the hiring wording, and the evidence must show both.
    for p in pages:
        for m in HIRING_CONTEXT.finditer(p.text):
            lo = max(0, m.start() - 150)
            role = FRONT_DESK_ROLES.search(p.text[lo : m.end() + 150])
            if role and ROLE_NOT.search(p.text[max(0, lo + role.start() - 40) : lo + role.start()]):
                role = None  # "speak with our customer service reps": the team, not an opening
            if role:
                a, b = lo + role.start(), lo + role.end()
                start, end = min(a, m.start()), max(b, m.end())
                width = max(SNIPPET, end - start + 20)
                sig["hiring_receptionist"] = Hit(
                    True, snippet(p.text, start, end, width=width), p.url
                )
                break
        if "hiring_receptionist" in sig:
            break

    # --- value / fit -------------------------------------------------------
    if h := _first(PRICING, pages, not_before=PRICING_NOT):
        sig["pricing_hints"] = h
    if h := _first(MULTI_LOCATION, pages, not_before=MULTI_LOCATION_NOT):
        sig["multiple_locations"] = h
    if h := _first(NEW_PATIENTS, pages, not_before=NEW_PATIENTS_NOT):
        sig["new_patients_welcome"] = h
    if "is_chain" not in sig and (h := _first(OWNER_OPERATED, pages, not_before=OWNER_NOT)):
        sig["owner_operated"] = h

    # --- contacts ----------------------------------------------------------
    region = business.get("country") or "US"
    ex.phones = _site_phones(pages, region)
    usable = [p for p in ex.phones if (ph := nz.normalize_phone(p, region)) and ph.usable]
    if usable:
        sig["single_phone_number"] = Hit(
            len(usable) == 1,
            f"Phone numbers on site: {', '.join(usable[:5])}",
            home.url,
            len(usable),
        )
    ex.emails = _site_emails(pages)

    # --- does this site belong to this business? ---------------------------
    listed = business.get("phone")
    words = [
        w
        for w in (business.get("name_key") or "").split()
        if len(w) >= 3 and w not in nz._GENERIC_WORDS
    ]
    # Same normalisation as name_key: "Joe's" on the site matches the listing key "joes".
    site_text = re.sub(r"['\u2019`]", "", " ".join((p.title + " " + p.text).lower() for p in pages))
    name_match = any(re.search(rf"\b{re.escape(w)}\b", site_text) for w in words) if words else None
    phone_match = bool(listed and listed in ex.phones)
    # Owner decision 2026-12-20: a number the business publishes as its main number on its own site
    # is accepted when the listing has none, or the listed number isn't on the site. Only when the
    # business's name is on the site (otherwise it may be another firm's site).
    main = (
        _site_main_phone(pages, region)
        if not phone_match
        and name_match
        and _strong_name_match(business.get("name_key") or "", pages)
        else None
    )
    if main:
        ex.site_main_phone = main
        ex.flags.append("phone_from_site")
    elif listed and ex.phones and not phone_match:
        ex.flags.append("phone_not_on_site")
    if name_match is False and not phone_match:
        ex.flags.append("website_mismatch")
    elif name_match is False:
        # The number is on the site, but the name isn't: the caller would reach a firm with another name.
        ex.flags.append("name_not_on_site")
    if len(home.text) < 300:
        ex.flags.append("thin_homepage")  # likely JS-rendered: signals may be missing
    return ex
