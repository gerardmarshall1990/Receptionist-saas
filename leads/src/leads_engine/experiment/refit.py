"""Weekly scoring refit report from call outcomes (all dialled leads, any source).

Per lead (attempts collapsed with stats.lead_outcome):
  connect = a decision-maker conversation; demo / trial / paid as recorded.
Tables:
  1. by dial band (1-hiring-fresh / 1-strong / 1-hours / 2): leads, connect %, demo per connect,
     trial per connect, paid per connect, with 95% Wilson intervals.
  2. by niche.
  3. by signal: demo-per-connect for leads WITH the signal vs WITHOUT it (lift), and a suggestion:
     raise / lower / keep the weight. Only when both groups have >= MIN_CONNECTS connects and the
     intervals don't overlap; otherwise "not enough data". Suggestions are for review: weights change
     only by a config edit + version bump.
  4. data quality: wrong numbers, closed businesses, has an answering service (feeds the rules).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

import psycopg

from leads_engine.config_loader import AppConfig
from leads_engine.experiment.stats import Attempt, lead_outcome, wilson

MIN_CONNECTS = 30


def _pct(k: int, n: int) -> str:
    if not n:
        return "-"
    lo, hi = wilson(k, n)
    return f"{100 * k / n:.1f}% ({100 * lo:.0f}-{100 * hi:.0f})"


def load(url: str) -> list[dict[str, Any]]:
    """One row per dialled lead: outcome flags, band, niche, true signals."""
    with psycopg.connect(url) as conn:
        att: dict[str, list[Attempt]] = defaultdict(list)
        band: dict[str, str] = {}
        for bid, disp, demo, trial, paid, db in conn.execute(
            "select business_id, disposition, demo_booked, trial_started, paid, dial_band"
            " from outcomes order by called_at"
        ):
            att[str(bid)].append(Attempt(disp, demo, trial, paid))
            band[str(bid)] = db or band.get(str(bid)) or "unknown"
        if not att:
            return []
        meta = {
            str(r[0]): (r[1], set(r[2] or ()))
            for r in conn.execute(
                "select b.id, case when b.category = 'law_small' then 'law_' || coalesce(b.subcategory, '')"
                " else b.category end, (select array_agg(s.signal) from signals s"
                " where s.business_id = b.id and s.value) from businesses b where b.id::text = any(%s)",
                (sorted(att),),
            )
        }
    rows = []
    for bid, a in att.items():
        o = lead_outcome(a)
        niche, sig = meta.get(bid, ("unknown", set()))
        rows.append({"id": bid, "band": band[bid], "niche": niche, "signals": sig,
                     "connect": o["conversation"], "demo": o["demo"], "trial": o["trial"],
                     "paid": o["paid"], "bad_data": o["bad_data"]})  # fmt: skip
    return rows


def _group_table(rows: list[dict[str, Any]], key: str) -> list[str]:
    g: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        g[r[key]].append(r)
    out = ["| " + key.title() + " | Leads dialled | Connect % | Demo / connect | Trial / connect | Paid / connect |",
           "|---|---:|---:|---:|---:|---:|"]  # fmt: skip
    for k in sorted(g, key=lambda k: -len(g[k])):
        rs = g[k]
        c = [r for r in rs if r["connect"]]
        out.append(f"| {k} | {len(rs):,} | {_pct(len(c), len(rs))} | "
                   f"{_pct(sum(r['demo'] for r in c), len(c))} | {_pct(sum(r['trial'] for r in c), len(c))} | "
                   f"{_pct(sum(r['paid'] for r in c), len(c))} |")  # fmt: skip
    return out


def suggest(rows: list[dict[str, Any]], cfg: AppConfig) -> list[str]:
    out = ["| Signal | Weight now | Demo/connect WITH | Demo/connect WITHOUT | Lift | Suggestion |",
           "|---|---:|---:|---:|---:|---|"]  # fmt: skip
    conn_rows = [r for r in rows if r["connect"]]
    for s, w in sorted(cfg.scoring.signal_weights.items(), key=lambda kv: -kv[1]):
        if w == 0:
            continue
        a = [r for r in conn_rows if s in r["signals"]]
        b = [r for r in conn_rows if s not in r["signals"]]
        ka, kb = sum(r["demo"] for r in a), sum(r["demo"] for r in b)
        if len(a) < MIN_CONNECTS or len(b) < MIN_CONNECTS:
            out.append(
                f"| {s} | {w:g} | {_pct(ka, len(a))} | {_pct(kb, len(b))} | - | not enough data |"
            )
            continue
        ra, rb = ka / len(a), kb / len(b)
        lift = ra / rb if rb else float("inf")
        (la, ha), (lb, hb) = wilson(ka, len(a)), wilson(kb, len(b))
        if la > hb:
            sug = "raise (converts better, intervals separate)"
        elif ha < lb:
            sug = "lower (converts worse, intervals separate)"
        else:
            sug = "keep (no clear difference yet)"
        out.append(
            f"| {s} | {w:g} | {_pct(ka, len(a))} | {_pct(kb, len(b))} | {lift:.2f}x | {sug} |"
        )
    return out


def report(url: str, cfg: AppConfig) -> str:
    rows = load(url)
    now = datetime.now(UTC)
    head = [f"# Scoring refit report — {now:%Y-%m-%d}", "",
            "Built from every imported call outcome (AlphaCall and experiments). A lead is a **connect** when a "
            "decision-maker conversation happened; rates are per lead with 95% intervals. Suggestions are for "
            "review only: weights change by a config edit + version bump.", ""]  # fmt: skip
    if not rows:
        return "\n".join([*head, "No call outcomes imported yet.", ""])
    bad = sum(r["bad_data"] for r in rows)
    return "\n".join([
        *head,
        f"Leads dialled: **{len(rows):,}**, connects: **{sum(r['connect'] for r in rows):,}**, "
        f"demos: **{sum(r['demo'] for r in rows):,}**, trials: **{sum(r['trial'] for r in rows):,}**, "
        f"paid: **{sum(r['paid'] for r in rows):,}**. Bad data (wrong number / closed): {bad:,}.",
        "",
        "## 1. By dial band (band 2 verdict needs ~300 connects per arm)", "",
        *_group_table(rows, "band"), "",
        "## 2. By niche", "",
        *_group_table(rows, "niche"), "",
        f"## 3. Signals: demo per connect with vs without (min {MIN_CONNECTS} connects each side)", "",
        *suggest(rows, cfg), "",
    ])  # fmt: skip
