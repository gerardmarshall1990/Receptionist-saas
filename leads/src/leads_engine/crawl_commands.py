"""`leads crawl ...` commands (Stage 2)."""

from __future__ import annotations

import argparse
import asyncio
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from leads_engine.config_loader import CrawlConfig, load_config
from leads_engine.crawl import report as rpt
from leads_engine.crawl import retry, runner
from leads_engine.crawl.compact import all_signatures, compact_file
from leads_engine.crawl.store import run_extract
from leads_engine.runs import recorded_run
from leads_engine.settings import PROJECT_ROOT, get_settings

REPORTS_DIR = PROJECT_ROOT / "docs" / "reports"


def cmd_enqueue(args: argparse.Namespace) -> int:
    s = get_settings()
    cfg = load_config(s.config_dir)
    weights = runner.crawl_weights(cfg.categories)
    n = runner.enqueue(s.database_url, "all" if args.all else "pilot", weights)
    print(f"enqueued or re-prioritised {n} sites (best first)")
    return 0


def _crawl_cfg(cfg: Any, args: argparse.Namespace) -> CrawlConfig:
    """config/crawl.yaml with this run's overrides, re-validated (floors still apply)."""
    over = {k: v for k, v in (("concurrency_sites", args.concurrency),
                              ("per_site_delay_s", args.per_site_delay),
                              ("timeout_s", args.timeout)) if v is not None}  # fmt: skip
    return CrawlConfig.model_validate({**cfg.crawl.model_dump(), **over})


def cmd_run(args: argparse.Namespace) -> int:
    s = get_settings()
    cfg = load_config(s.config_dir)
    crawl_cfg = _crawl_cfg(cfg, args)
    if args.dry_run:
        print(json.dumps(rpt.queue_status(s.database_url) | {
            "would_claim_up_to": args.max_sites, "time_limit_min": args.minutes,
            "concurrency_sites": crawl_cfg.concurrency_sites,
            "per_site_delay_s": crawl_cfg.per_site_delay_s, "timeout_s": crawl_cfg.timeout_s,
            "max_pages_per_site": cfg.crawl.max_pages_per_site, "user_agent": cfg.crawl.user_agent,
            "cost_usd": 0.0,
        }, indent=1))  # fmt: skip
        return 0
    params = {"max_sites": args.max_sites, "minutes": args.minutes,
              "concurrency_sites": crawl_cfg.concurrency_sites,
              "per_site_delay_s": crawl_cfg.per_site_delay_s, "timeout_s": crawl_cfg.timeout_s,
              "pending_only": args.pending_only}  # fmt: skip
    with recorded_run(s.database_url, "stage2.crawl", cfg.config_hash, dry_run=False,
                      budget_usd=s.run_budget_usd, params=params) as run:  # fmt: skip
        run.counts = asyncio.run(
            runner.run(s.database_url, crawl_cfg, s.data_dir, max_sites=args.max_sites,
                       time_limit_s=args.minutes * 60, run_id=run.id,
                       signatures=all_signatures(cfg), niche_batch=args.batch,
                       pending_only=args.pending_only)
        )  # fmt: skip
    print(f"crawl: {run.counts}")
    return 0


def cmd_retry_queue(args: argparse.Namespace) -> int:
    s = get_settings()
    cfg = load_config(s.config_dir)
    counts = retry.queue_pass(s.database_url, s.data_dir, args.pass_no, cfg.crawl.max_attempts,
                              threads=args.dns_threads)  # fmt: skip
    print(json.dumps(counts, indent=1))
    return 0


def cmd_retry_report(args: argparse.Namespace) -> int:
    s = get_settings()
    counts, md = retry.report(s.database_url, s.data_dir)
    if args.out:
        Path(args.out).write_text(md, encoding="utf-8")
    (s.data_dir / "error-retry" / "report.json").write_text(json.dumps(counts, indent=1))
    print(md)
    return 0


def cmd_extract(args: argparse.Namespace) -> int:
    s = get_settings()
    cfg = load_config(s.config_dir)
    with recorded_run(s.database_url, "stage2.extract", cfg.config_hash, dry_run=False,
                      budget_usd=s.run_budget_usd) as run:  # fmt: skip
        run.counts = run_extract(
            s.database_url,
            cfg,
            s.data_dir,
            full=args.full,
            new_only=args.new_only,
            tiers=[t for t in (args.tiers or "").split(",") if t] or None,
            niche_batch=args.batch,
        )
    print(f"extract: {json.dumps(run.counts, indent=1)}")
    return 0


def cmd_compact(args: argparse.Namespace) -> int:
    """Compact saved pages in place (frees ~58% of page storage; extraction results unchanged).
    Files are rewritten in parallel across CPUs; already compacted files are skipped."""
    import os
    from concurrent.futures import ProcessPoolExecutor

    s = get_settings()
    sigs = all_signatures(load_config(s.config_dir))
    files = sorted((s.data_dir / "crawl" / "pages").glob("*.parquet"))
    before = after = 0
    with ProcessPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        for i, (b, a) in enumerate(
            pool.map(compact_file, files, [sigs] * len(files), chunksize=4), 1
        ):
            before, after = before + b, after + a
            if i % 100 == 0 or i == len(files):
                print(
                    f"{i}/{len(files)} files: {before / 1e9:.2f} GB -> {after / 1e9:.2f} GB",
                    flush=True,
                )
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    print(json.dumps(rpt.queue_status(get_settings().database_url), indent=1))
    return 0


def cmd_report(args: argparse.Namespace) -> int:
    s = get_settings()
    cfg = load_config(s.config_dir)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    out = REPORTS_DIR / "stage2-crawl-pilot.md"
    out.write_text(rpt.build_report(s.database_url, cfg, s.data_dir))
    print(f"report -> {out}")
    return 0


def cmd_prune_pages(args: argparse.Namespace) -> int:
    from leads_engine.crawl.store import prune_pages

    s = get_settings()
    res = prune_pages(s.database_url, s.data_dir)
    print(f"prune-pages: {res['files_deleted']} files ({res['bytes_freed'] / 1e9:.1f} GB) deleted, "
          f"{res['sites_pruned']} sites pruned, {res['files_kept']} files kept")  # fmt: skip
    return 0


COMMANDS: dict[tuple[str, str], Callable[[argparse.Namespace], int]] = {
    ("crawl", "enqueue"): cmd_enqueue,
    ("crawl", "run"): cmd_run,
    ("crawl", "extract"): cmd_extract,
    ("crawl", "retry-queue"): cmd_retry_queue,
    ("crawl", "retry-report"): cmd_retry_report,
    ("crawl", "status"): cmd_status,
    ("crawl", "compact"): cmd_compact,
    ("crawl", "prune-pages"): cmd_prune_pages,
    ("crawl", "report"): cmd_report,
}


def add_parser(groups: Any) -> None:
    c = groups.add_parser("crawl", help="Stage 2: polite website crawl + signals").add_subparsers(
        dest="command", required=True
    )
    e = c.add_parser(
        "enqueue", help="queue websites of the pilot sample (or --all loaded businesses)"
    )
    e.add_argument("--all", action="store_true")
    r = c.add_parser("run", help="crawl queued sites (resumable)")
    r.add_argument("--max-sites", type=int, default=1000)
    r.add_argument("--minutes", type=float, default=120)
    r.add_argument("--dry-run", action="store_true")
    r.add_argument(
        "--batch", help="only sites of businesses in this niche_batch (e.g. tier1-pilot)"
    )
    r.add_argument("--concurrency", type=int, help="sites at once (default: config)")
    r.add_argument("--per-site-delay", type=float, help="seconds between requests to one site")
    r.add_argument("--timeout", type=float, help="request timeout, seconds")
    r.add_argument(
        "--pending-only", action="store_true", help="never re-claim errored sites (retry pass)"
    )
    rq = c.add_parser(
        "retry-queue", help="error retry pass: re-queue transient errors (DNS-checked)"
    )
    rq.add_argument("--pass", dest="pass_no", type=int, required=True, choices=[1, 2])
    rq.add_argument("--dns-threads", type=int, default=32)
    rr = c.add_parser("retry-report", help="error retry pass: recovered sites, new Band 1 leads")
    rr.add_argument("--out", help="also write the markdown report here")
    ex = c.add_parser(
        "extract", help="signals/emails/phones from saved pages (no network; incremental)"
    )
    ex.add_argument(
        "--full", action="store_true", help="re-extract every finished site, not just new ones"
    )
    ex.add_argument(
        "--new-only",
        action="store_true",
        help="only newly crawled sites (skip version-bump re-extraction)",
    )
    ex.add_argument("--tiers", help="comma-separated tiers: limit version re-extraction to them")
    ex.add_argument("--batch", help="limit version re-extraction to this niche_batch's sites")
    c.add_parser("status", help="queue counts")
    c.add_parser(
        "prune-pages", help="delete saved pages of extracted sites (evidence stays in Postgres)"
    )
    c.add_parser("compact", help="compact saved pages in place (keeps what extraction reads)")
    c.add_parser("report", help="write docs/reports/stage2-crawl-pilot.md")
