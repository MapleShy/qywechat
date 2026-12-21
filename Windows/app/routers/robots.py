"""Robot (group webhook) management routes."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, HTTPException

from ..messaging import (
    PackError,
    create_robot,
    delete_robot,
    get_robot_row,
    list_robots_public,
    send_test_robot,
    update_robot,
)
from ..security import require_user

router = APIRouter(prefix="/api/robots", tags=["robots"], dependencies=[Depends(require_user)])


@router.get("")
def list_robots() -> dict:
    return {"robots": list_robots_public()}


@router.post("")
def add_robot(payload: dict = Body(...)) -> dict:
    try:
        robot = create_robot(
            name=str(payload.get("name") or ""),
            webhook_url=str(payload.get("webhook_url") or ""),
            note=str(payload.get("note") or ""),
            enabled=bool(payload.get("enabled", True)),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"robot": robot}


@router.put("/{robot_id}")
def edit_robot(robot_id: str, payload: dict = Body(...)) -> dict:
    try:
        robot = update_robot(robot_id, payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"robot": robot}


@router.delete("/{robot_id}")
def remove_robot(robot_id: str) -> dict:
    try:
        delete_robot(robot_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'"))
    except PackError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {"ok": True}


@router.post("/{robot_id}/test")
async def test_robot(robot_id: str) -> dict:
    if not get_robot_row(robot_id):
        raise HTTPException(status_code=404, detail="机器人不存在")
    try:
        return await send_test_robot(robot_id)
    except PackError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
