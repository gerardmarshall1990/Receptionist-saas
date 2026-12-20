"""Load config/defaults.yaml for the granny-flat scanner."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]
DEFAULTS = ROOT / "config" / "defaults.yaml"


def load(path: str | Path | None = None, area: str | None = None) -> dict[str, Any]:
    """area: a key of `areas` (e.g. west_auckland); also read from GF_AREA. Default: the top-level `area`."""
    cfg = yaml.safe_load(Path(path or os.environ.get("GF_CONFIG") or DEFAULTS).read_text())
    key = area or os.environ.get("GF_AREA")
    if key:
        if key not in cfg.get("areas", {}):
            raise KeyError(f"unknown area '{key}'; choose from {sorted(cfg.get('areas', {}))}")
        cfg["area"] = dict(cfg["areas"][key])
    d = Path(cfg["storage"]["dir"])
    cfg["storage"]["dir"] = str(d if d.is_absolute() else ROOT / d)
    os.makedirs(cfg["storage"]["dir"], exist_ok=True)
    return cfg


def area_slug(cfg: dict) -> str:
    return cfg["area"]["name"].lower().replace(" ", "_")
