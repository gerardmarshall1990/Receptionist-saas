"""List-level duplicate removal (owner, 2026-12-21).

The universe build merges duplicates inside one build, but listings loaded in different builds or
batches, and locations whose phone was replaced by the site's main number after crawling, can still
reach the list twice. Before export, rows on the list (pass, pending, band 2) are linked when they
share:

- `name_postcode`: the same normalized name (`&`/and, spacing, punctuation, Inc/LLC/Ltd/Co/Corp...)
  and postcode;
- `phone`: the same phone number;
- `domain_city`: the same website domain in the same city;
- `domain_name`: the same website domain and normalized name in any city (two locations of one
  company: the owner is the same buyer).

Each linked group keeps one row: the best list status, then tier, score, reasons, email; ties on id.
"""

from __future__ import annotations

import hashlib
from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from leads_engine.config_loader import TIER_RANK
from leads_engine.universe import normalize as nz

DUPLICATE_BLOCK = "duplicate_listing"
KEY_KINDS = ("phone", "name_postcode", "domain_city", "domain_name")


def key_hash(key: tuple[str, ...]) -> int:
    """A list key as a signed 64-bit int, its kind in the low 2 bits. An export holds millions of
    keys; tuples of strings cost ~10x the memory. Two different keys share a hash with odds of
    about 1 in 10^6 per export at 6M keys (such a pair would be linked as duplicates)."""
    h = int.from_bytes(
        hashlib.blake2b("\x1f".join(key).encode(), digest_size=8).digest(), "big", signed=True
    )
    return (h & ~3) | KEY_KINDS.index(key[0])


def key_kind(key: int | tuple[str, ...]) -> str:
    return KEY_KINDS[key & 3] if isinstance(key, int) else key[0]


@dataclass(frozen=True, slots=True)
class Member:
    business_id: str
    keys: tuple[Any, ...]  # key_hash ints (tuples of strings also work)
    rank: tuple[Any, ...]
    location: dict[str, str | None] = field(default_factory=dict)


def list_keys(row: Mapping[str, Any]) -> tuple[tuple[str, ...], ...]:
    country = row.get("country") or ""
    nk = nz.name_key(row.get("name"))
    keys: list[tuple[str, ...]] = []
    if row.get("e164"):
        keys.append(("phone", row["e164"]))
    postcode = nz.postcode_for(row.get("postcode"), country) if row.get("postcode") else None
    if nk and postcode and not nz.is_generic_name(nk):
        keys.append(("name_postcode", country, nk, postcode))
    domain = row.get("domain")
    if domain:
        city = " ".join((row.get("city") or "").lower().split())
        if city:
            keys.append(("domain_city", domain, country, row.get("state") or "", city))
        if nk and not nz.is_generic_name(nk):
            keys.append(("domain_name", domain, nk))
    return tuple(keys)


def member(row: Mapping[str, Any], list_status: str) -> Member:
    """`list_status`: pass | pending | band2."""
    rank = (
        0 if list_status == "band2" else 1,
        TIER_RANK.get(row.get("tier") or "", 0),
        float(row.get("total") or 0.0),
        int(row.get("n_reasons") or 0),
        bool(row.get("email")),
    )
    location = {
        "city": row.get("city"),
        "state": row.get("state"),
        "postcode": row.get("postcode"),
        "address": row.get("address"),
        "phone_e164": row.get("e164"),
    }
    return Member(str(row["id"]), tuple(key_hash(k) for k in list_keys(row)), rank, location)


def _place(loc: Mapping[str, Any]) -> tuple[str, str]:
    """Same place = same street address (or, without one, same postcode/city)."""
    addr = " ".join(nz.norm_text(loc.get("address") or "").split())
    return (addr, (loc.get("postcode") or loc.get("city") or "").lower())


def add_locations(
    kept: Mapping[str, dict[str, Any]], dup_of: Mapping[str, str], members: Mapping[str, Member]
) -> None:
    """Set `locations` / `other_locations` on each kept record from its duplicates: listings at the
    kept record's place (or each other's) are the same location twice, not another location."""
    others: dict[str, list[Member]] = {}
    for dup, keep in sorted(dup_of.items()):
        others.setdefault(keep, []).append(members[dup])
    for keep, dups in others.items():
        rec = kept.get(keep)
        if rec is None:
            continue
        seen = {_place(members[keep].location)}
        extra = []
        for m in dups:
            if _place(m.location) not in seen:
                seen.add(_place(m.location))
                extra.append(dict(m.location))
        rec["locations"] = 1 + len(extra)
        rec["other_locations"] = extra


def find_duplicates(members: Iterable[Member]) -> tuple[dict[str, str], Counter[str]]:
    """Returns ({duplicate id: kept id}, merges by key kind)."""
    ms = list(members)
    parent = list(range(len(ms)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    by_kind: Counter[str] = Counter()
    first: dict[Any, int] = {}
    for i, m in enumerate(ms):
        for k in m.keys:
            j = first.setdefault(k, i)
            if j != i:
                ri, rj = find(i), find(j)
                if ri != rj:
                    parent[max(ri, rj)] = min(ri, rj)
                    by_kind[key_kind(k)] += 1
    groups: dict[int, list[int]] = {}
    for i in range(len(ms)):
        groups.setdefault(find(i), []).append(i)
    dup_of: dict[str, str] = {}
    for idx in groups.values():
        if len(idx) < 2:
            continue
        # Best rank wins; on a tie the smallest id (stable across runs).
        keep = max(idx, key=lambda i: (ms[i].rank, _neg(ms[i].business_id)))
        for i in idx:
            if i != keep:
                dup_of[ms[i].business_id] = ms[keep].business_id
    return dup_of, by_kind


def _neg(s: str) -> tuple[int, ...]:
    return tuple(-ord(c) for c in s)


def merge_locations(
    rec: dict[str, Any], own: Mapping[str, Any], extra: Iterable[Mapping[str, Any]]
) -> None:
    """Add more duplicate listings to a kept record's `locations` / `other_locations` (same rule as
    `add_locations`: a listing at a place already counted is not another location)."""
    seen = {_place(own), *(_place(x) for x in rec.get("other_locations") or [])}
    others = list(rec.get("other_locations") or [])
    for loc in extra:
        if _place(loc) not in seen:
            seen.add(_place(loc))
            others.append(dict(loc))
    rec["other_locations"] = others
    rec["locations"] = 1 + len(others)
