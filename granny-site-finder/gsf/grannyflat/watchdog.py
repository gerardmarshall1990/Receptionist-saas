"""Hourly check-in: make sure the batch run and the progress counter are running; restart whichever is not
(from cache: every stage resumes) and record the restart, which PROGRESS.md shows.

  python -m gsf.grannyflat.watchdog            # prints a one-line status per area
"""
from __future__ import annotations

import json
import os
import subprocess
import time

from .batch import AREAS, done_marker, log_path
from .config import load

EVENTS = "data/grannyflat/progress_events.jsonl"


def _running(module: str) -> bool:
    """Is `python3 -m <module>` running? Anchored to the interpreter so a shell whose command text merely mentions
    the module (e.g. the command that runs this check) does not count."""
    pat = r"^\S*python3?(\.\d+)? -m " + module.replace(".", r"\.") + r"( |$)"
    return subprocess.run(["pgrep", "-f", pat], capture_output=True).returncode == 0


def _detach(cmd: str, log: str):
    subprocess.Popen(["setsid", "nohup", "bash", "-c", cmd], stdout=open(log, "a"), stderr=subprocess.STDOUT,
                     stdin=subprocess.DEVNULL, start_new_session=True)


def event(text: str):
    os.makedirs(os.path.dirname(EVENTS), exist_ok=True)
    with open(EVENTS, "a") as fh:
        fh.write(json.dumps({"t": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "event": text}) + "\n")


def watch_args() -> str:
    return " ".join(f"--watch {k}={log_path(k)}" for k in ["henderson", *AREAS])


def main(argv=None) -> int:
    import sys
    argv = sys.argv[1:] if argv is None else argv
    # The container is reclaimed when the session is idle unless a harness-tracked background task is running, so
    # by default the batch is NOT started detached: the check-in launches `python3 -m gsf.grannyflat.batch` as a
    # tracked background task when this prints BATCH_NOT_RUNNING. --detach starts it here instead.
    detach_batch = "--detach" in argv
    if not os.path.exists(".env"):                       # lost on container restart; the key itself is injected
        with open(".env", "w") as fh:                    # by the network proxy
            fh.write("LINZ_API_KEY=proxy-injected\n")
        event(".env recreated (container restart)")
    pending = [k for k in AREAS if not os.path.exists(done_marker(k))]
    restarted = []
    if pending and not _running("gsf.grannyflat.batch") and not _running("gsf.grannyflat.run"):
        if detach_batch:
            _detach(f"python3 -m gsf.grannyflat.batch {' '.join(pending)}", "data/grannyflat_batch.log")
            restarted.append("batch run")
            event(f"batch run restarted from cache ({', '.join(pending)})")
        else:
            print("BATCH_NOT_RUNNING: launch as a tracked background task: python3 -m gsf.grannyflat.batch "
                  + " ".join(pending))
    if not _running("gsf.grannyflat.progress"):
        _detach(f"nice -n 19 python3 -m gsf.grannyflat.progress {watch_args()} --every 1800", "data/progress.log")
        restarted.append("progress counter")
        event("progress counter restarted")
    elif restarted:                                      # counter is up: publish the event now, not in 30 min
        subprocess.run(f"nice -n 19 python3 -m gsf.grannyflat.progress {watch_args()} --once", shell=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print("restarted: " + (", ".join(restarted) or "nothing (all running)"))
    for k in AREAS:
        cfg = load(area=k)
        lp = log_path(k)
        last = ""
        if os.path.exists(lp):
            with open(lp, errors="replace") as fh:
                lines = [l.strip() for l in fh if l[:2].isdigit()]
            last = lines[-1] if lines else ""
        state = "done" if os.path.exists(done_marker(k)) else ("running" if k == next(iter(pending), None) else "queued")
        print(f"{cfg['area']['name']}: {state}  {last}")
    return 0


def record(text: str):
    """Log an event from the command line: python -c 'from gsf.grannyflat.watchdog import record; record("...")'."""
    event(text)


if __name__ == "__main__":
    raise SystemExit(main())
