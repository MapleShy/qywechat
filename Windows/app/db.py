"""SQLite helpers and schema."""
from __future__ import annotations

import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Iterator

from . import config


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def to_iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def utcnow_iso() -> str:
    return to_iso(utcnow())


def parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except Exception:
        return None


class _RetryConn:
    """Thin proxy over sqlite3.Connection that re-opens on transient read-only/busy errors.

    On Windows a WAL database occasionally reports SQLITE_READONLY ("attempt to write a
    readonly database") when the WAL index file is contended by another connection. If that
    happens on the first statement of the block (nothing pending yet), retrying on a fresh
    connection is safe and avoids random node failures.
    """

    def __init__(self, path: str):
        self._path = path
        self._count = 0
        self._open()

    def _open(self) -> None:
        conn = sqlite3.connect(self._path, timeout=30, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=30000")
        conn.execute("PRAGMA foreign_keys=ON")
        self._c = conn

    @staticmethod
    def _retryable(exc: Exception) -> bool:
        if not isinstance(exc, sqlite3.OperationalError):
            return False
        msg = str(exc).lower()
        return any(k in msg for k in ("readonly", "read-only", "locked", "busy"))

    def _call(self, name: str, *args, **kwargs):
        attempts = 6
        for attempt in range(attempts):
            try:
                result = getattr(self._c, name)(*args, **kwargs)
                self._count += 1
                return result
            except sqlite3.OperationalError as exc:
                if not self._retryable(exc) or attempt == attempts - 1 or self._count > 0:
                    raise
                time.sleep(0.05 * (2**attempt))
                try:
                    self._c.close()
                except Exception:
                    pass
                self._open()

    def execute(self, *args, **kwargs):
        return self._call("execute", *args, **kwargs)

    def executemany(self, *args, **kwargs):
        return self._call("executemany", *args, **kwargs)

    def executescript(self, *args, **kwargs):
        return self._call("executescript", *args, **kwargs)

    def commit(self) -> None:
        self._c.commit()
        self._count = 0

    def rollback(self) -> None:
        self._c.rollback()
        self._count = 0

    def close(self) -> None:
        self._c.close()

    def __getattr__(self, name):
        return getattr(self._c, name)


@contextmanager
def db() -> Iterator[sqlite3.Connection]:
    config.ensure_dirs()
    conn = _RetryConn(str(config.DB_PATH))
    try:
        # journal_mode=WAL is set once in init_db(); toggling it on every connection
        # takes a write lock and can race with concurrent writers.
        yield conn
        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        try:
            conn.close()
        except Exception:
            pass


SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS robots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    webhook_enc TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media_files (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    kind TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_packs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    items_json TEXT NOT NULL DEFAULT '[]',
    variables_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    definition_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_schedules (
    workflow_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    cron TEXT NOT NULL,
    timezone TEXT NOT NULL,
    next_run_at TEXT,
    last_run_at TEXT,
    PRIMARY KEY (workflow_id, node_id)
);

CREATE TABLE IF NOT EXISTS flow_runs (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    workflow_name TEXT NOT NULL,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    duration_ms INTEGER,
    inputs_json TEXT NOT NULL DEFAULT '{}',
    outputs_json TEXT,
    error TEXT,
    log_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_flow_runs_started ON flow_runs(started_at);
CREATE INDEX IF NOT EXISTS idx_flow_runs_workflow ON flow_runs(workflow_id);

CREATE TABLE IF NOT EXISTS push_logs (
    id TEXT PRIMARY KEY,
    run_id TEXT,
    source TEXT NOT NULL,
    robot_id TEXT,
    robot_name TEXT NOT NULL DEFAULT '',
    pack_id TEXT,
    pack_name TEXT NOT NULL DEFAULT '',
    item_index INTEGER NOT NULL DEFAULT 0,
    msgtype TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    request_json TEXT,
    response_json TEXT,
    error TEXT,
    duration_ms INTEGER,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_logs_created ON push_logs(created_at);

CREATE TABLE IF NOT EXISTS scripts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    filename TEXT NOT NULL,
    runtime TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS secrets (
    name TEXT PRIMARY KEY,
    value_enc TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def init_db() -> None:
    config.ensure_dirs()
    with db() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.executescript(SCHEMA)


def get_setting(key: str, default: str | None = None) -> str | None:
    with db() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(key: str, value: str) -> None:
    with db() as conn:
        conn.execute(
            "INSERT INTO settings(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )


def purge_old_logs(retention_days: int = config.LOG_RETENTION_DAYS) -> dict:
    """Delete workflow runs and push logs older than retention window."""
    cutoff = to_iso(utcnow() - timedelta(days=retention_days))
    with db() as conn:
        runs = conn.execute("DELETE FROM flow_runs WHERE started_at < ?", (cutoff,)).rowcount
        pushes = conn.execute("DELETE FROM push_logs WHERE created_at < ?", (cutoff,)).rowcount
    return {"flow_runs": runs, "push_logs": pushes, "cutoff": cutoff}
