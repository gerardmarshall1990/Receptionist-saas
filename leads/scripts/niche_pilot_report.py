# ruff: noqa: E501, S311  (report text lines; sample order is not security-relevant)
"""Niche pilot report: per-niche crawl, contact, tier and gate stats + sample leads with reasons.

    uv run python scripts/niche_pilot_report.py [batch] [out.md] [--samples 20]

Reads Postgres only (no network). Niche = category, or law practice area for law rows.
"""

from __future__ import annotations

import random
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import psycopg

from leads_engine.settings import get_settings

ROOT = Path(__file__).resolve().parents[1]
CRAWLED = ("done", "blocked", "robots_disallowed", "offsite", "parked", "error")


def niche(category: str, sub: str | None) -> str:
    return f"law_{sub}" if category == "law_small" else category


def pct(n: int, d: int) -> str:
    return f"{100 * n / d:.1f}%" if d else "-"


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    batch = args[0] if args else "tier1-pilot"
    out = Path(args[1]) if len(args) > 1 else ROOT / "docs" / "reports" / "tier1-pilot.md"
    n_samples = 20
    if "--samples" in sys.argv:
        n_samples = int(sys.argv[sys.argv.index("--samples") + 1])
    url = get_settings().database_url
    with psycopg.connect(url) as c:
        rows = c.execute(
            "select b.id, b.category, b.subcategory, b.domain, b.phone_status, b.tier,"
            " b.compliance_status, b.compliance_blocks, s.status,"
            " exists (select 1 from emails e where e.business_id = b.id and e.origin = 'business_site')"
            " from businesses b left join crawl_sites s on s.domain = b.domain"
            " where b.niche_batch = %s",
            (batch,),
        ).fetchall()
        cost = c.execute(
            "select coalesce(sum(cost_usd), 0) from runs where started_at >="
            " (select min(first_seen_at) from businesses where niche_batch = %s)",
            (batch,),
        ).fetchone()
        reasons: dict[str, list[tuple[str, str, str]]] = {}
        for bid, sig, ev, src in c.execute(
            "select r.business_id, r.signal, r.evidence, r.source_url from reasons r"
            " join businesses b on b.id = r.business_id"
            " where b.niche_batch = %s and b.compliance_status = 'pending' and r.weight > 0"
            " order by r.business_id, r.weight desc",
            (batch,),
        ):
            reasons.setdefault(str(bid), []).append((sig, ev, src))
        names = {
            str(r[0]): r[1:]
            for r in c.execute(
                "select id, name, city, state, phone, score, tier from businesses"
                " where niche_batch = %s and compliance_status = 'pending'",
                (batch,),
            )
        }
    spent = float(cost[0]) if cost else 0.0

    by: dict[str, list[tuple[object, ...]]] = {}
    for r in rows:
        by.setdefault(niche(r[1], r[2]), []).append(r)
    table = []
    blocks: Counter[str] = Counter()
    tot: Counter[str] = Counter()
    for k in sorted(by):
        rs = by[k]
        web = [r for r in rs if r[3]]
        attempted = [r for r in web if r[8] in CRAWLED]
        done = [r for r in web if r[8] == "done"]
        phone = sum(1 for r in done if r[4] in ("likely", "verified"))
        email = sum(1 for r in done if r[9])
        a = sum(1 for r in rs if r[5] == "A")
        b = sum(1 for r in rs if r[5] == "B")
        pend = sum(1 for r in rs if r[6] == "pending")
        for r in rs:
            if r[6] == "blocked" and r[5] in ("A", "B"):
                blocks.update(r[7] or [])
        c_ = Counter(rows=len(rs), web=len(web), attempted=len(attempted), done=len(done),
                     phone=phone, email=email, a=a, b=b, pending=pend)  # fmt: skip
        tot.update(c_)
        table.append([k, len(rs), len(web), f"{len(done):,} / {len(attempted):,} ({pct(len(done), len(attempted))})",
                      pct(phone, len(done)), pct(email, len(done)), a, b, pend])  # fmt: skip
    table.append(["**All**", tot["rows"], tot["web"],
                  f"{tot['done']:,} / {tot['attempted']:,} ({pct(tot['done'], tot['attempted'])})",
                  pct(tot["phone"], tot["done"]), pct(tot["email"], tot["done"]), tot["a"], tot["b"],
                  tot["pending"]])  # fmt: skip

    lines = [
        f"# Niche pilot report: `{batch}`",
        "",
        f"Generated {datetime.now(UTC):%Y-%m-%d %H:%M} UTC by `scripts/niche_pilot_report.py`.",
        "",
        "## Per niche",
        "",
        "- **Crawl success** = sites fetched and parsed / sites attempted (blocked, robots-disallowed, offsite,",
        "  parked and errors count as attempted).",
        "- **Phone confirmed** = listed phone found on the business's own site (status likely or verified), of",
        "  crawled sites.",
        "- **Email** = an address published on the business's own site, of crawled sites.",
        '- **Pending** = tier A/B and passed every current gate check. Shown as "compliance pending" (DNC,',
        "  line type and country rules not checked for this batch).",
        "",
        "| Niche | Rows | With website | Crawl success | Phone confirmed | Email | Tier A | Tier B | Pending |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
        *[
            "| " + " | ".join(f"{x:,}" if isinstance(x, int) else str(x) for x in r) + " |"
            for r in table
        ],
        "",
        f"**LLM cost per lead: ${spent / max(tot['pending'], 1):.4f}** (total ${spent:.2f}: no LLM or paid API runs",
        "in this pipeline; signals, scores and openers are rule-based).",
        "",
        "Top reasons tier A/B leads were blocked: "
        + ", ".join(f"`{k}` {v:,}" for k, v in blocks.most_common(6)),
        "",
        f"## {n_samples} sample leads per niche (random, compliance pending)",
        "",
    ]
    rnd = random.Random(f"{batch}-samples")
    for k in sorted(by):
        ids = sorted(str(r[0]) for r in by[k] if r[6] == "pending" and str(r[0]) in reasons)
        pick = rnd.sample(ids, min(n_samples, len(ids)))
        lines += [f"### {k} ({len(ids):,} pending)", ""]
        for bid in pick:
            name, city, st, phone, score, tier = names[bid]
            lines.append(
                f"- **{name}** ({city}, {st}) · {phone} · tier {tier}, score {float(score):.0f}"
            )
            for sig, ev, src in reasons[bid][:3]:
                q = " ".join((ev or "").split())[:200].replace("|", "/")
                lines.append(f'  - {sig}: "{q}" ([source]({src}))')
        lines.append("")
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"report -> {out}")


if __name__ == "__main__":
    main()
