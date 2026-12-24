"""Workflow CRUD, manual run, cron preview, single-node test."""
from __future__ import annotations

import json
import uuid

from fastapi import APIRouter, Body, Depends, HTTPException

from .. import config
from ..db import db, utcnow_iso
from ..engine import (
    PackError,
    default_workflow_definition,
    get_trigger_node,
    is_workflow_running,
    normalize_definition,
    preview_cron,
    rebuild_schedule,
    start_manual_run,
    test_single_node,
    validate_workflow,
)
from ..security import require_user

router = APIRouter(prefix="/api/workflows", tags=["workflows"], dependencies=[Depends(require_user)])
WORKFLOW_EXPORT_FORMAT = "qywechat-workflow"
WORKFLOW_EXPORT_VERSION = 1


def _validation_error(errors: list[str]) -> HTTPException:
    return HTTPException(status_code=422, detail={"message": "流程校验未通过", "errors": errors})


def _row(workflow_id: str) -> dict:
    with db() as conn:
        row = conn.execute("SELECT * FROM workflows WHERE id = ?", (workflow_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="工作流不存在")
    return dict(row)


def _schedule_line(workflow_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM workflow_schedules WHERE workflow_id = ? LIMIT 1", (workflow_id,)).fetchone()
    return dict(row) if row else None


def _last_run(workflow_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute(
            "SELECT id, status, trigger, started_at, finished_at, duration_ms, error FROM flow_runs "
            "WHERE workflow_id = ? ORDER BY started_at DESC LIMIT 1",
            (workflow_id,),
        ).fetchone()
    return dict(row) if row else None


def _summary(row: dict) -> dict:
    try:
        definition = normalize_definition(json.loads(row["definition_json"]))
    except Exception:
        definition = {"nodes": [], "edges": []}
    trigger = get_trigger_node(definition) or {}
    cfg = trigger.get("config") or {}
    sched = _schedule_line(row["id"])
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "enabled": bool(row["enabled"]),
        "node_count": len(definition.get("nodes") or []),
        "edge_count": len(definition.get("edges") or []),
        "schedule": {
            "enabled": bool(cfg.get("schedule_enabled")),
            "cron": cfg.get("cron") or "",
            "timezone": cfg.get("timezone") or config.DEFAULT_TIMEZONE,
            "next_run_at": sched.get("next_run_at") if sched else None,
            "last_run_at": sched.get("last_run_at") if sched else None,
        },
        "running": is_workflow_running(row["id"]),
        "last_run": _last_run(row["id"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _detail(row: dict) -> dict:
    out = _summary(row)
    try:
        out["definition"] = normalize_definition(json.loads(row["definition_json"]))
    except Exception:
        out["definition"] = default_workflow_definition()
    return out


@router.get("/cron-preview")
def cron_preview(cron: str = "", timezone: str = config.DEFAULT_TIMEZONE) -> dict:
    try:
        items = preview_cron(cron, timezone, 5)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail={"message": "Cron 表达式不合法", "errors": [str(exc)]})
    return {"items": items}


@router.post("/test-node")
async def test_node(payload: dict = Body(...)) -> dict:
    workflow_id = str(payload.get("workflow_id") or "")
    try:
        row = _row(workflow_id)
    except HTTPException:
        raise HTTPException(status_code=404, detail="请先保存工作流，再测试节点")
    node = payload.get("node")
    if not isinstance(node, dict) or not node.get("type"):
        raise HTTPException(status_code=400, detail="节点配置缺失")
    context = payload.get("context") if isinstance(payload.get("context"), dict) else {}
    return await test_single_node(row, node, context)


@router.get("")
def list_workflows() -> dict:
    with db() as conn:
        rows = conn.execute("SELECT * FROM workflows ORDER BY updated_at DESC").fetchall()
    return {"workflows": [_summary(dict(r)) for r in rows]}


@router.post("")
def create_workflow(payload: dict = Body(...)) -> dict:
    name = str(payload.get("name") or "未命名工作流").strip() or "未命名工作流"
    if len(name) > 80:
        raise HTTPException(status_code=400, detail="工作流名称不能超过 80 个字符")
    description = str(payload.get("description") or "").strip()[:500]
    definition = payload.get("definition") if payload.get("definition") is not None else default_workflow_definition()
    normalized, errors = validate_workflow(definition)
    if errors:
        raise _validation_error(errors)
    wid = uuid.uuid4().hex[:12]
    now = utcnow_iso()
    with db() as conn:
        conn.execute(
            "INSERT INTO workflows(id, name, description, definition_json, enabled, created_at, updated_at) VALUES(?,?,?,?,?,?,?)",
            (wid, name, description, json.dumps(normalized, ensure_ascii=False), 1, now, now),
        )
    rebuild_schedule(wid, normalized)
    return {"workflow": _detail(_row(wid))}


@router.post("/import")
def import_workflow(payload: dict = Body(...)) -> dict:
    wrapped = payload.get("workflow") if isinstance(payload.get("workflow"), dict) else None
    if wrapped is not None:
        fmt = payload.get("format")
        if fmt and fmt != WORKFLOW_EXPORT_FORMAT:
            raise HTTPException(status_code=400, detail="不是 qywechat 工作流导出文件")
        if payload.get("format_version") not in (None, WORKFLOW_EXPORT_VERSION):
            raise HTTPException(status_code=400, detail="不支持该工作流导出格式版本")
        source = wrapped
    else:
        source = payload
    definition = source.get("definition")
    if not isinstance(definition, dict):
        raise HTTPException(status_code=400, detail="导入内容缺少 definition")
    name = str(source.get("name") or "导入的工作流").strip()[:80] or "导入的工作流"
    description = str(source.get("description") or "").strip()[:500]
    created = create_workflow({"name": name, "description": description, "definition": definition})
    workflow = created["workflow"]
    if source.get("enabled") is False:
        workflow = toggle_workflow(workflow["id"], {"enabled": False})["workflow"]
    return {"workflow": workflow}


@router.get("/{workflow_id}")
def get_workflow(workflow_id: str) -> dict:
    return {"workflow": _detail(_row(workflow_id))}


@router.get("/{workflow_id}/export")
def export_workflow(workflow_id: str) -> dict:
    row = _row(workflow_id)
    try:
        definition = normalize_definition(json.loads(row["definition_json"]))
    except Exception:
        definition = default_workflow_definition()
    return {
        "format": WORKFLOW_EXPORT_FORMAT,
        "format_version": WORKFLOW_EXPORT_VERSION,
        "exported_at": utcnow_iso(),
        "app_version": config.APP_VERSION,
        "workflow": {
            "name": row["name"],
            "description": row["description"],
            "enabled": bool(row["enabled"]),
            "definition": definition,
        },
    }


@router.put("/{workflow_id}")
def update_workflow(workflow_id: str, payload: dict = Body(...)) -> dict:
    row = _row(workflow_id)
    name = str(payload.get("name", row["name"])).strip() or row["name"]
    if len(name) > 80:
        raise HTTPException(status_code=400, detail="工作流名称不能超过 80 个字符")
    description = str(payload.get("description", row["description"])).strip()[:500]
    definition = payload.get("definition")
    if definition is None:
        definition = json.loads(row["definition_json"])
    normalized, errors = validate_workflow(definition)
    if errors:
        raise _validation_error(errors)
    now = utcnow_iso()
    with db() as conn:
        conn.execute(
            "UPDATE workflows SET name=?, description=?, definition_json=?, updated_at=? WHERE id=?",
            (name, description, json.dumps(normalized, ensure_ascii=False), now, workflow_id),
        )
    rebuild_schedule(workflow_id, normalized)
    return {"workflow": _detail(_row(workflow_id))}


@router.patch("/{workflow_id}")
def toggle_workflow(workflow_id: str, payload: dict = Body(...)) -> dict:
    row = _row(workflow_id)
    enabled = 1 if bool(payload.get("enabled")) else 0
    now = utcnow_iso()
    with db() as conn:
        conn.execute("UPDATE workflows SET enabled=?, updated_at=? WHERE id=?", (enabled, now, workflow_id))
    rebuild_schedule(workflow_id, json.loads(row["definition_json"]))
    return {"workflow": _detail(_row(workflow_id))}


@router.delete("/{workflow_id}")
def delete_workflow(workflow_id: str) -> dict:
    _row(workflow_id)
    if is_workflow_running(workflow_id):
        raise HTTPException(status_code=409, detail="工作流正在运行中，暂时不能删除")
    with db() as conn:
        conn.execute("DELETE FROM workflows WHERE id = ?", (workflow_id,))
        conn.execute("DELETE FROM workflow_schedules WHERE workflow_id = ?", (workflow_id,))
    return {"ok": True}


@router.post("/{workflow_id}/run")
async def run_workflow(workflow_id: str, payload: dict = Body(default={})) -> dict:
    row = _row(workflow_id)
    inputs = payload.get("inputs") if isinstance(payload.get("inputs"), dict) else {}
    try:
        run_id = await start_manual_run(row, inputs)
    except PackError as exc:
        message = str(exc)
        raise HTTPException(status_code=409 if "正在运行" in message else 422, detail=message)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return {"run_id": run_id}
