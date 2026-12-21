"""Message pack ("消息工坊") routes: CRUD, manual send, markdown summary."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, HTTPException

from ..messaging import (
    PackError,
    build_pack_summary,
    delete_pack,
    get_pack_row,
    list_packs,
    pack_public,
    save_pack,
    send_pack,
)
from ..security import require_user

router = APIRouter(prefix="/api/message-packs", tags=["message-packs"], dependencies=[Depends(require_user)])


@router.get("")
def list_message_packs() -> dict:
    return {"packs": list_packs()}


@router.post("")
def create_message_pack(payload: dict = Body(...)) -> dict:
    try:
        pack = save_pack(None, payload)
    except PackError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"pack": pack}


@router.post("/summary")
def preview_summary(payload: dict = Body(...)) -> dict:
    pack = {
        "name": str(payload.get("name") or "未命名消息包"),
        "items": payload.get("items") if isinstance(payload.get("items"), list) else [],
        "variables": payload.get("variables") if isinstance(payload.get("variables"), list) else [],
    }
    values = payload.get("values") if isinstance(payload.get("values"), dict) else {}
    try:
        markdown = build_pack_summary(pack, values)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"生成摘要失败：{exc}")
    return {"markdown": markdown}


@router.get("/{pack_id}")
def get_message_pack(pack_id: str) -> dict:
    row = get_pack_row(pack_id)
    if not row:
        raise HTTPException(status_code=404, detail="消息包不存在")
    return {"pack": pack_public(row)}


@router.put("/{pack_id}")
def update_message_pack(pack_id: str, payload: dict = Body(...)) -> dict:
    try:
        pack = save_pack(pack_id, payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'"))
    except PackError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"pack": pack}


@router.delete("/{pack_id}")
def remove_message_pack(pack_id: str) -> dict:
    try:
        delete_pack(pack_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'"))
    except PackError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {"ok": True}


@router.post("/{pack_id}/send")
async def send_message_pack(pack_id: str, payload: dict = Body(...)) -> dict:
    row = get_pack_row(pack_id)
    if not row:
        raise HTTPException(status_code=404, detail="消息包不存在")
    robot_ids = payload.get("robot_ids") if isinstance(payload.get("robot_ids"), list) else []
    values = payload.get("variables") if isinstance(payload.get("variables"), dict) else {}
    try:
        result = await send_pack(row, robot_ids, values, source="manual")
    except PackError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"result": result}
