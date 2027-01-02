"""Email file for AlphaCall (owner, 2027-01-02): one row per gate-passing lead with an email.

Written next to each whole-universe export as `emails.csv.gz` (+ `emails.json`, counts only), from
the export's own files (bands 1, 2 and 3). Emails are only ones published on the business's own
site (spec: no guessed or personal addresses). Suppression is re-read when the file is written:
a row is dropped if its business, phone, email, website domain or the email's domain is
suppressed. The file holds contact data: it stays on the VM (data/ is gitignored), never in git.
"""

from __future__ import annotations

import csv
import gzip
import json
from collections import Counter
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import psycopg
import pyarrow.parquet as pq

from leads_engine.compliance.export import BAND2_FILES, BAND3_FILE, load_suppression

EMAIL_FILE = "emails.csv.gz"
EMAIL_COUNTS = "emails.json"
FIELDS = (
    "business_id", "name", "phone_e164", "email", "email_status", "dial_band", "band", "country",
)  # fmt: skip
# Band 1 sub-bands (docs/status.md uses the same rule): a 1-strong lead counts once, under its
# strongest signal by scoring weight (the rule the opener uses).
STRONG_SPLIT: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("1-strong: leave-a-message", ("leave_message_text",)),
    ("1-strong: hiring receptionist", ("hiring_receptionist", "hiring_job_post")),
    ("1-strong: phone-only booking", ("phone_only_booking",)),
)


def sub_band(dial_band: str | None, signals: list[str] | None) -> str:
    if dial_band != "1-strong":
        return dial_band or "?"
    have = set(signals or ())
    return next((label for label, sig in STRONG_SPLIT if have & set(sig)), "1-strong: other")


def _domain(url: str | None) -> str | None:
    if not url:
        return None
    host = urlsplit(url if "//" in url else f"//{url}").hostname or ""
    return host.removeprefix("www.").lower() or None


def _suppressed(r: dict[str, Any], supp: dict[str, set[str]]) -> bool:
    email = (r["email"] or "").lower()
    return bool(
        r["business_id"] in supp["business_id"]
        or (r["phone_e164"] and r["phone_e164"] in supp["phone_e164"])
        or email in supp["email"]
        or email.rpartition("@")[2] in supp["domain"]
        or (_domain(r["website"]) or "") in supp["domain"]
    )


def write_email_file(export_dir: Path, url: str) -> dict[str, Any]:
    """Write emails.csv.gz + emails.json into `export_dir`; returns the counts."""
    with psycopg.connect(url) as conn:
        supp = load_suppression(conn)
    files = (("1", "leads.parquet"), ("2", BAND2_FILES[0]), ("3", BAND3_FILE))
    cols = [*FIELDS, "website", "signals", "compliance_status"]
    counts: Counter[str] = Counter()
    tmp = export_dir / f".{EMAIL_FILE}.tmp"
    with gzip.open(tmp, "wt", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(FIELDS), lineterminator="\n")
        w.writeheader()
        for band, name in files:
            path = export_dir / name
            if not path.exists():
                continue
            for batch in pq.ParquetFile(path).iter_batches(batch_size=50_000, columns=cols):
                for r in batch.to_pylist():
                    if band == "1" and r["compliance_status"] != "pass":
                        continue
                    counts[f"leads:band{band}"] += 1
                    if not r["email"]:
                        continue
                    if _suppressed(r, supp):
                        counts["suppressed"] += 1
                        continue
                    w.writerow({k: r[k] for k in FIELDS})
                    c = r["country"] or "?"
                    counts[f"email:{c}:band{band}"] += 1
                    if band == "1":
                        counts[f"email:{c}:{sub_band(r['dial_band'], r['signals'])}"] += 1
    tmp.replace(export_dir / EMAIL_FILE)
    out = {"export": export_dir.name, "counts": dict(sorted(counts.items()))}
    (export_dir / EMAIL_COUNTS).write_text(json.dumps(out, indent=2))
    return out
