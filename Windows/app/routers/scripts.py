"""Script library routes: upload, read/edit, delete, test."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, UploadFile

from ..script_runner import run_script_file
from ..scripts_store import (
    ScriptError,
    create_script,
    delete_script,
    get_script,
    get_script_max_bytes,
    get_script_row,
    list_scripts,
    script_limit_error,
    update_script,
)
from ..security import require_user

router = APIRouter(prefix="/api/scripts", tags=["scripts"], dependencies=[Depends(require_user)])


@router.get("")
def list_script_files() -> dict:
    return {"scripts": list_scripts()}


@router.post("")
async def upload_script(
    file: UploadFile = File(...),
    name: str = Form(""),
    description: str = Form(""),
) -> dict:
    limit = get_script_max_bytes()
    if getattr(file, "size", None) and file.size > limit:
        raise HTTPException(status_code=400, detail=script_limit_error(limit))
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status_code=400, detail=script_limit_error(limit))
    try:
        script = create_script(file.filename or "", data, name, description)
    except ScriptError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"script": script}


@router.get("/{script_id}")
def read_script(script_id: str) -> dict:
    try:
        return {"script": get_script(script_id)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'"))


@router.put("/{script_id}")
def save_script(script_id: str, payload: dict = Body(...)) -> dict:
    try:
        script = update_script(script_id, payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'"))
    except ScriptError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"script": script}


@router.post("/{script_id}/test")
async def test_script(script_id: str, payload: dict | None = Body(default=None)) -> dict:
    """Run the saved script once with JSON args (stdin) and return parsed stdout. Does not write run/push logs."""
    row = get_script_row(script_id)
    if not row:
        raise HTTPException(status_code=404, detail="脚本不存在")
    payload = payload if isinstance(payload, dict) else {}
    args = payload.get("args", {})
    if args is None:
        args = {}
    if not isinstance(args, dict):
        raise HTTPException(status_code=400, detail='测试参数必须是 JSON 对象，例如 {"a": 5, "b": 3}')
    raw_timeout = payload.get("timeout", 30)
    if isinstance(raw_timeout, bool) or not isinstance(raw_timeout, (int, float, str)):
        raise HTTPException(status_code=400, detail="超时时间必须是 1 到 300 的整数")
    try:
        timeout = int(raw_timeout)
        if isinstance(raw_timeout, float) and raw_timeout != timeout:
            raise ValueError
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="超时时间必须是 1 到 300 的整数")
    if not (1 <= timeout <= 300):
        raise HTTPException(status_code=400, detail="超时时间必须在 1 到 300 秒之间")
    try:
        result = await run_script_file(row, args, timeout)
    except ScriptError as exc:
        return {"ok": False, "error": str(exc), "output": None, "stdout": "", "stderr": "", "duration_ms": None}
    return {"ok": True, **result}


@router.delete("/{script_id}")
def remove_script(script_id: str) -> dict:
    try:
        delete_script(script_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'"))
    except ScriptError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {"ok": True}
