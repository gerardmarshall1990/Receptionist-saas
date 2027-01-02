"""Peak memory of a long job, for docs/status.md.

A daemon thread rewrites a small JSON file every `every_s` seconds with the process's peak RSS
(VmHWM) and peak swap. An OOM-killed job leaves its last sample with state "running" and a pid
that no longer exists, so the status page can say it was killed and at what size.
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any


def _status_kb() -> dict[str, int]:
    out: dict[str, int] = {}
    try:
        for line in Path("/proc/self/status").read_text().splitlines():
            k, _, v = line.partition(":")
            if k in ("VmHWM", "VmRSS", "VmSwap"):
                out[k] = int(v.split()[0])
    except OSError:  # not Linux
        pass
    return out


@contextmanager
def watch(path: Path, label: str, every_s: float = 30.0) -> Iterator[None]:
    started = time.time()
    peak_swap = 0
    stop = threading.Event()

    def write(state: str) -> None:
        nonlocal peak_swap
        kb = _status_kb()
        peak_swap = max(peak_swap, kb.get("VmSwap", 0))
        rec: dict[str, Any] = {
            "label": label, "pid": os.getpid(), "state": state, "started": started,
            "updated": time.time(), "peak_rss_kb": kb.get("VmHWM", 0), "peak_swap_kb": peak_swap,
        }  # fmt: skip
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(json.dumps(rec))
        tmp.replace(path)

    def loop() -> None:
        while not stop.wait(every_s):
            write("running")

    path.parent.mkdir(parents=True, exist_ok=True)
    write("running")
    t = threading.Thread(target=loop, daemon=True)
    t.start()
    try:
        yield
    except BaseException:
        stop.set()
        write("failed")
        raise
    stop.set()
    write("done")
