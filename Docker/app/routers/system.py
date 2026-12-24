"""Dashboard, secrets vault, runtime diagnostics, maintenance."""
from __future__ import annotations

import platform
import re
import shutil
import subprocess
import sys
import time
import logging
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException

from .. import config
from ..changelog import CHANGELOG
from ..db import db, purge_old_logs, set_setting, get_setting, utcnow_iso, to_iso
from ..security import decrypt_text, encrypt_text, require_user
from ..scripts_store import (
    DEFAULT_SCRIPT_MAX_BYTES,
    MAX_SCRIPT_MAX_BYTES,
    MIN_SCRIPT_MAX_BYTES,
    ScriptError,
    get_script_max_bytes,
    set_script_max_bytes,
)

router = APIRouter(prefix="/api", tags=["system"], dependencies=[Depends(require_user)])

SECRET_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
logger = logging.getLogger(__name__)


@router.get("/dashboard")
def dashboard() -> dict:
    tz = ZoneInfo(config.DEFAULT_TIMEZONE)
    local_now = datetime.now(tz)
    today_start = to_iso(local_now.replace(hour=0, minute=0, second=0, microsecond=0))
    with db() as conn:
        robots = conn.execute("SELECT COUNT(*) c FROM robots").fetchone()["c"]
        robots_enabled = conn.execute("SELECT COUNT(*) c FROM robots WHERE enabled = 1").fetchone()["c"]
        packs = conn.execute("SELECT COUNT(*) c FROM message_packs").fetchone()["c"]
        workflows = conn.execute("SELECT COUNT(*) c FROM workflows").fetchone()["c"]
        workflows_enabled = conn.execute("SELECT COUNT(*) c FROM workflows WHERE enabled = 1").fetchone()["c"]
        schedules = conn.execute(
            "SELECT COUNT(*) c FROM workflow_schedules ws JOIN workflows w ON w.id = ws.workflow_id "
            "WHERE w.enabled = 1 AND ws.next_run_at IS NOT NULL"
        ).fetchone()["c"]
        push_total = conn.execute("SELECT COUNT(*) c FROM push_logs WHERE created_at >= ?", (today_start,)).fetchone()["c"]
        push_success = conn.execute(
            "SELECT COUNT(*) c FROM push_logs WHERE created_at >= ? AND status = 'success'", (today_start,)
        ).fetchone()["c"]
        upcoming = conn.execute(
            "SELECT ws.workflow_id, ws.cron, ws.timezone, ws.next_run_at, w.name AS workflow_name "
            "FROM workflow_schedules ws JOIN workflows w ON w.id = ws.workflow_id "
            "WHERE w.enabled = 1 AND ws.next_run_at IS NOT NULL ORDER BY ws.next_run_at ASC LIMIT 6"
        ).fetchall()
        recent_runs = conn.execute(
            "SELECT id, workflow_id, workflow_name, trigger, status, started_at, finished_at, duration_ms, error "
            "FROM flow_runs ORDER BY started_at DESC LIMIT 6"
        ).fetchall()
        recent_pushes = conn.execute(
            "SELECT id, source, robot_name, pack_name, msgtype, status, error, created_at "
            "FROM push_logs ORDER BY created_at DESC LIMIT 8"
        ).fetchall()
    return {
        "counts": {
            "robots": robots,
            "robots_enabled": robots_enabled,
            "packs": packs,
            "workflows": workflows,
            "workflows_enabled": workflows_enabled,
            "schedules": schedules,
        },
        "today": {
            "total": push_total,
            "success": push_success,
            "failed": push_total - push_success,
            "success_rate": round(push_success * 100.0 / push_total, 1) if push_total else None,
        },
        "upcoming": [dict(r) for r in upcoming],
        "recent_runs": [dict(r) for r in recent_runs],
        "recent_pushes": [dict(r) for r in recent_pushes],
    }


# ---------------------------------------------------------------------------
# Secrets vault
# ---------------------------------------------------------------------------
def _secret_public(row) -> dict:
    return {"name": row["name"], "masked": "••••••••", "updated_at": row["updated_at"]}


@router.get("/secrets")
def list_secrets() -> dict:
    with db() as conn:
        rows = conn.execute("SELECT name, updated_at FROM secrets ORDER BY name ASC").fetchall()
    return {"secrets": [_secret_public(r) for r in rows]}


@router.put("/secrets/{name}")
def put_secret(name: str, payload: dict = Body(...)) -> dict:
    if not SECRET_NAME_RE.match(name):
        raise HTTPException(status_code=400, detail="密钥名只能包含字母、数字、下划线，且不能以数字开头（最长 64 位）")
    value = str(payload.get("value") or "")
    if not value:
        raise HTTPException(status_code=400, detail="密钥值不能为空")
    if len(value) > 8192:
        raise HTTPException(status_code=400, detail="密钥值过长（最多 8192 字符）")
    now = utcnow_iso()
    with db() as conn:
        conn.execute(
            "INSERT INTO secrets(name, value_enc, updated_at) VALUES(?,?,?) "
            "ON CONFLICT(name) DO UPDATE SET value_enc=excluded.value_enc, updated_at=excluded.updated_at",
            (name, encrypt_text(value), now),
        )
    return {"secret": {"name": name, "masked": "••••••••", "updated_at": now}}


@router.delete("/secrets/{name}")
def delete_secret(name: str) -> dict:
    with db() as conn:
        cur = conn.execute("DELETE FROM secrets WHERE name = ?", (name,))
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="密钥不存在")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
def _settings_public() -> dict:
    return {
        "script_max_bytes": get_script_max_bytes(),
        "script_max_bytes_default": DEFAULT_SCRIPT_MAX_BYTES,
        "script_max_bytes_min": MIN_SCRIPT_MAX_BYTES,
        "script_max_bytes_max": MAX_SCRIPT_MAX_BYTES,
    }


@router.get("/settings")
def read_settings() -> dict:
    return _settings_public()


@router.put("/settings")
def update_settings(payload: dict = Body(...)) -> dict:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="请求体必须是 JSON 对象")
    if "script_max_bytes" in payload:
        try:
            set_script_max_bytes(payload.get("script_max_bytes"))
        except ScriptError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    return _settings_public()


# ---------------------------------------------------------------------------
# Runtime / maintenance
# ---------------------------------------------------------------------------
_node_info_cache: tuple[float, tuple[bool, str | None]] | None = None


def _node_info(force: bool = False) -> tuple[bool, str | None]:
    global _node_info_cache
    now = time.monotonic()
    if not force and _node_info_cache is not None and now - _node_info_cache[0] < 60.0:
        return _node_info_cache[1]
    from ..script_runner import find_node

    node = find_node()
    if not node:
        _node_info_cache = (now, (False, None))
        return False, None
    try:
        res = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=4)
        if res.returncode == 0:
            result = (True, (res.stdout or "").strip())
            _node_info_cache = (now, result)
            return result
    except Exception:
        pass
    _node_info_cache = (now, (False, None))
    return False, None


@router.get("/runtime")
def runtime_info(refresh: bool = False) -> dict:
    node_ok, node_version = _node_info(force=refresh)
    return {
        "app_name": config.APP_NAME,
        "version": config.APP_VERSION,
        "python_version": platform.python_version(),
        "python_executable": sys.executable,
        "node_available": node_ok,
        "node_version": node_version,
        "data_dir": str(config.DATA_DIR),
        "log_retention_days": config.LOG_RETENTION_DAYS,
        "default_timezone": config.DEFAULT_TIMEZONE,
        "wecom_api_base": config.WECOM_BASE_URL,
    }


@router.get("/changelog")
def changelog_info() -> dict:
    return {"version": config.APP_VERSION, "entries": CHANGELOG}


def _trigger_watchtower_update() -> None:
    """Ask the Watchtower HTTP API to check and update the labeled app container now."""
    base = config.UPDATE_TRIGGER_URL.rstrip("/")
    if not base:
        return
    headers = {"Authorization": f"Bearer {config.UPDATE_TRIGGER_TOKEN}"} if config.UPDATE_TRIGGER_TOKEN else {}
    try:
        response = httpx.post(base + "/v1/update", headers=headers, timeout=300.0)
        if response.status_code >= 400:
            logger.warning("Watchtower update API HTTP %s: %s", response.status_code, response.text[:200])
        else:
            logger.info("Watchtower update requested: %s", response.text[:300])
    except Exception:
        logger.exception("Watchtower update request failed")


@router.post("/update")
def trigger_update(background_tasks: BackgroundTasks) -> dict:
    if not config.UPDATE_TRIGGER_URL or not config.UPDATE_TRIGGER_TOKEN:
        raise HTTPException(
            status_code=503,
            detail="当前部署未配置自动更新。请使用带 Watchtower HTTP API 的 docker-compose.auto.yml，并设置 UPDATE_TRIGGER_URL / UPDATE_TRIGGER_TOKEN。",
        )
    background_tasks.add_task(_trigger_watchtower_update)
    return {
        "ok": True,
        "started": True,
        "message": "已开始检测更新；如果发现新镜像，Watchtower 会自动更新并重启容器。",
    }


@router.post("/maintenance/purge-logs")
def purge_logs() -> dict:
    result = purge_old_logs(config.LOG_RETENTION_DAYS)
    return {"ok": True, **result}
