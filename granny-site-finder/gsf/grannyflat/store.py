"""SQLite state for the granny-flat scanner: the `sources` table records every download."""
from __future__ import annotations

import json
import os
import sqlite3
import time


class State:
    def __init__(self, path: str):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.path = path
        with self._c() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS sources (
                name TEXT, area TEXT, url TEXT, records INTEGER, downloaded_at TEXT, detail TEXT,
                PRIMARY KEY (name, area))""")
            c.execute("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)")

    def _c(self):
        return sqlite3.connect(self.path, timeout=30)

    def record_source(self, name: str, area: str, url: str, records: int, detail: dict | None = None) -> None:
        with self._c() as c:
            c.execute("INSERT OR REPLACE INTO sources VALUES (?,?,?,?,?,?)",
                      (name, area, url, records, time.strftime("%Y-%m-%d %H:%M:%S"), json.dumps(detail or {})))

    def sources(self, area: str) -> list[dict]:
        with self._c() as c:
            c.row_factory = sqlite3.Row
            return [dict(r) for r in c.execute("SELECT * FROM sources WHERE area=? ORDER BY name", (area,))]
