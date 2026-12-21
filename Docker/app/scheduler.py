"""In-process scheduler: polls workflow_schedules and launches due runs."""
from __future__ import annotations

import asyncio
import time
import traceback

from . import config
from .db import db, purge_old_logs, utcnow_iso
from .engine import compute_next_run, rebuild_all_schedules, recover_stale_runs, start_scheduled_run


async def scheduler_loop() -> None:
    last_purge = 0.0
    while True:
        try:
            now_iso = utcnow_iso()
            with db() as conn:
                due = conn.execute(
                    "SELECT ws.workflow_id, ws.node_id, ws.cron, ws.timezone, ws.next_run_at "
                    "FROM workflow_schedules ws JOIN workflows w ON w.id = ws.workflow_id "
                    "WHERE w.enabled = 1 AND ws.next_run_at IS NOT NULL AND ws.next_run_at <= ?",
                    (now_iso,),
                ).fetchall()
            for sched in due:
                try:
                    next_run = compute_next_run(sched["cron"], sched["timezone"])
                except Exception:
                    next_run = None
                with db() as conn:
                    cur = conn.execute(
                        "UPDATE workflow_schedules SET next_run_at = ?, last_run_at = ? "
                        "WHERE workflow_id = ? AND node_id = ? AND next_run_at = ?",
                        (next_run, now_iso, sched["workflow_id"], sched["node_id"], sched["next_run_at"]),
                    )
                if cur.rowcount == 0:
                    continue
                with db() as conn:
                    wf = conn.execute("SELECT * FROM workflows WHERE id = ?", (sched["workflow_id"],)).fetchone()
                if not wf or not wf["enabled"]:
                    continue
                await start_scheduled_run(dict(wf))
            if time.monotonic() - last_purge > 3600:
                purge_old_logs(config.LOG_RETENTION_DAYS)
                last_purge = time.monotonic()
        except asyncio.CancelledError:
            raise
        except Exception:
            traceback.print_exc()
        await asyncio.sleep(2.0)


def startup_recovery() -> None:
    """Called once when the app starts: close stale runs, recompute next runs from now (no catch-up), purge old logs."""
    recover_stale_runs()
    rebuild_all_schedules()
    purge_old_logs(config.LOG_RETENTION_DAYS)
