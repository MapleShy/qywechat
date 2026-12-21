"""Instant message route: edit once and send immediately, nothing is saved."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, HTTPException

from ..messaging import PackError, send_instant
from ..security import require_user

router = APIRouter(prefix="/api/instant", tags=["instant"], dependencies=[Depends(require_user)])


@router.post("/send")
async def send_instant_message(payload: dict = Body(...)) -> dict:
    robot_ids = payload.get("robot_ids") if isinstance(payload.get("robot_ids"), list) else []
    try:
        result = await send_instant(str(payload.get("type") or ""), payload.get("config"), robot_ids)
    except PackError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"result": result}
