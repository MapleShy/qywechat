"""Run history and push log routes."""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, Query

from ..db import db
from ..security import require_user

router = APIRouter(prefix="/api", tags=["logs"], dependencies=[Depends(require_user)])


def _json_or_none(text: str | None):
    if text is None:
        return None
    try:
        return json.loads(text)
    except Exception:
        return text


@router.get("/runs")
def list_runs(
    workflow_id: str | None = Query(default=None),
    status: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict:
    sql = (
        "SELECT id, workflow_id, workflow_name, trigger, status, started_at, finished_at, duration_ms, error "
        "FROM flow_runs WHERE 1=1"
    )
    params: list = []
    if workflow_id:
        sql += " AND workflow_id = ?"
        params.append(workflow_id)
    if status:
        sql += " AND status = ?"
        params.append(status)
    sql += " ORDER BY started_at DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])
    with db() as conn:
        rows = conn.execute(sql, params).fetchall()
    return {"runs": [dict(r) for r in rows]}


@router.get("/runs/{run_id}")
def get_run(run_id: str) -> dict:
    with db() as conn:
        row = conn.execute("SELECT * FROM flow_runs WHERE id = ?", (run_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="运行记录不存在")
    out = dict(row)
    out["inputs"] = _json_or_none(out.pop("inputs_json", None)) or {}
    out["outputs"] = _json_or_none(out.pop("outputs_json", None))
    out["log"] = _json_or_none(out.pop("log_json", None)) or []
    return {"run": out}


@router.get("/push-logs")
def list_push_logs(
    status: str | None = Query(default=None),
    source: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    offset: int = Query(default=0, ge=0),
) -> dict:
    sql = (
        "SELECT id, run_id, source, robot_id, robot_name, pack_id, pack_name, item_index, msgtype, status, error, duration_ms, created_at "
        "FROM push_logs WHERE 1=1"
    )
    params: list = []
    if status:
        sql += " AND status = ?"
        params.append(status)
    if source:
        sql += " AND source = ?"
        params.append(source)
    sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])
    with db() as conn:
        rows = conn.execute(sql, params).fetchall()
    return {"logs": [dict(r) for r in rows]}


@router.get("/push-logs/{log_id}")
def get_push_log(log_id: str) -> dict:
    with db() as conn:
        row = conn.execute("SELECT * FROM push_logs WHERE id = ?", (log_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="推送记录不存在")
    out = dict(row)
    out["request"] = _json_or_none(out.pop("request_json", None))
    out["response"] = _json_or_none(out.pop("response_json", None))
    return {"log": out}
