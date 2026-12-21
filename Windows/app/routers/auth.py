"""Authentication routes: first-run setup, login, logout, change password."""
from __future__ import annotations

import time
from collections import defaultdict

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status as http_status

from .. import config
from ..security import (
    admin_exists,
    admin_username,
    clear_session_cookie,
    create_session,
    require_user,
    set_admin,
    set_session_cookie,
    verify_password,
    verify_session,
)
from ..db import get_setting

router = APIRouter(prefix="/api/auth", tags=["auth"])

_failures: dict[str, list[float]] = defaultdict(list)
_WINDOW = 300.0
_MAX_FAILS = 8


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _check_rate(ip: str) -> None:
    now = time.monotonic()
    recent = [t for t in _failures[ip] if now - t < _WINDOW]
    _failures[ip] = recent
    if len(recent) >= _MAX_FAILS:
        raise HTTPException(status_code=429, detail="登录失败次数过多，请 5 分钟后再试")


def _record_failure(ip: str) -> None:
    _failures[ip].append(time.monotonic())


def _valid_username(name: str) -> bool:
    return 2 <= len(name) <= 32 and not any(ch.isspace() for ch in name)


@router.get("/status")
def auth_status(request: Request) -> dict:
    user = verify_session(request.cookies.get(config.SESSION_COOKIE))
    return {
        "needs_setup": not admin_exists(),
        "authenticated": bool(user),
        "username": user,
        "app_name": config.APP_NAME,
        "version": config.APP_VERSION,
    }


@router.post("/setup")
def setup(response: Response, payload: dict = Body(...)) -> dict:
    if admin_exists():
        raise HTTPException(status_code=409, detail="管理员已初始化，请直接登录")
    username = str(payload.get("username") or "").strip()
    password = str(payload.get("password") or "")
    if not _valid_username(username):
        raise HTTPException(status_code=400, detail="用户名需为 2-32 个字符且不能包含空格")
    if len(password) < 8:
        raise HTTPException(status_code=400, detail="密码至少需要 8 个字符")
    if len(password) > 128:
        raise HTTPException(status_code=400, detail="密码过长")
    set_admin(username, password)
    set_session_cookie(response, create_session(username))
    return {"ok": True, "username": username}


@router.post("/login")
def login(request: Request, response: Response, payload: dict = Body(...)) -> dict:
    if not admin_exists():
        raise HTTPException(status_code=409, detail="尚未初始化管理员，请先完成初始化")
    ip = _client_ip(request)
    _check_rate(ip)
    username = str(payload.get("username") or "").strip()
    password = str(payload.get("password") or "")
    stored_hash = get_setting("admin_password_hash") or ""
    ok = username == admin_username() and verify_password(password, stored_hash)
    if not ok:
        _record_failure(ip)
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    _failures.pop(ip, None)
    set_session_cookie(response, create_session(username))
    return {"ok": True, "username": username}


@router.post("/logout")
def logout(response: Response) -> dict:
    clear_session_cookie(response)
    return {"ok": True}


@router.get("/me")
def me(user: str = Depends(require_user)) -> dict:
    return {"username": user}


@router.post("/change-password")
def change_password(payload: dict = Body(...), user: str = Depends(require_user)) -> dict:
    current = str(payload.get("current_password") or "")
    new = str(payload.get("new_password") or "")
    stored_hash = get_setting("admin_password_hash") or ""
    if not verify_password(current, stored_hash):
        raise HTTPException(status_code=400, detail="当前密码不正确")
    if len(new) < 8:
        raise HTTPException(status_code=400, detail="新密码至少需要 8 个字符")
    if len(new) > 128:
        raise HTTPException(status_code=400, detail="新密码过长")
    set_admin(user, new)
    return {"ok": True}
