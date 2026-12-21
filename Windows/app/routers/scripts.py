"""Script library routes: upload, read/edit, delete."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, UploadFile

from ..scripts_store import (
    MAX_SCRIPT_BYTES,
    ScriptError,
    create_script,
    delete_script,
    get_script,
    list_scripts,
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
    data = await file.read(MAX_SCRIPT_BYTES + 1)
    if len(data) > MAX_SCRIPT_BYTES:
        raise HTTPException(status_code=400, detail="脚本文件不能超过 512KB")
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


@router.delete("/{script_id}")
def remove_script(script_id: str) -> dict:
    try:
        delete_script(script_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'"))
    except ScriptError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {"ok": True}
