"""`leads jobs fetch|match|apply` — fresh hiring signal from the Adzuna jobs API ($0 free tier)."""

from __future__ import annotations

import argparse
from collections.abc import Callable
from typing import Any

from leads_engine.config_loader import load_config
from leads_engine.jobs import adzuna
from leads_engine.settings import get_settings


def _fetch(args: argparse.Namespace) -> int:
    app_id, app_key = adzuna.keys()
    url = get_settings().database_url
    for cc in [c.strip().lower() for c in args.countries.split(",") if c.strip()]:
        n = adzuna.store(url, adzuna.fetch(cc, app_id, app_key, max_pages=args.max_pages))
        print(f"{cc}: {n} new postings")
    return 0


def _match(args: argparse.Namespace) -> int:
    print(f"match: {adzuna.match(get_settings().database_url)}")
    return 0


def _apply(args: argparse.Namespace) -> int:
    s = get_settings()
    w = load_config(s.config_dir).scoring.signal_weights.get(adzuna.SIGNAL, 0)
    print(f"apply: {adzuna.apply_signals(s.database_url, w)}")
    return 0


COMMANDS: dict[tuple[str, str], Callable[[argparse.Namespace], int]] = {
    ("jobs", "fetch"): _fetch,
    ("jobs", "match"): _match,
    ("jobs", "apply"): _apply,
}


def add_parser(groups: Any) -> None:
    jp = groups.add_parser("jobs", help="fresh hiring signal (Adzuna)").add_subparsers(
        dest="command", required=True
    )
    f = jp.add_parser("fetch", help="receptionist/front-desk ads -> job_postings (needs API keys)")
    f.add_argument("--countries", default=",".join(adzuna.COUNTRIES))
    f.add_argument("--max-pages", type=int, default=20, help="50 ads per page, per country")
    jp.add_parser("match", help="match postings to businesses (exact name + state/city)")
    jp.add_parser("apply", help="write the hiring_job_post signal + hiring_fresh flag")
