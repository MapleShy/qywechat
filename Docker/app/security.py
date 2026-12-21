"""Password hashing, secret encryption, single-admin sessions."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, Request, Response, status

from . import config
from .db import get_setting, set_setting


# ---------------------------------------------------------------------------
# Secret encryption (Fernet key stored in data/secret.key)
# ---------------------------------------------------------------------------
@lru_cache(maxsize=1)
def _fernet() -> Fernet:
    config.ensure_dirs()
    if not config.KEY_PATH.exists():
        key = Fernet.generate_key()
        config.KEY_PATH.write_bytes(key)
        try:
            os.chmod(config.KEY_PATH, 0o600)
        except OSError:
            pass
    key = config.KEY_PATH.read_bytes().strip()
    return Fernet(key)


def encrypt_text(value: str) -> str:
    return _fernet().encrypt(value.encode("utf-8")).decode("ascii")


def decrypt_text(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("密文无法解密，secret.key 可能已更换") from exc


# ---------------------------------------------------------------------------
# Password hashing (stdlib scrypt)
# ---------------------------------------------------------------------------
def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    n, r, p = 2**14, 8, 1
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=32)
    return f"scrypt${n}${r}${p}${_b64e(salt)}${_b64e(dk)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt_b64, dk_b64 = stored.split("$")
        if scheme != "scrypt":
            return False
        salt = _b64d(salt_b64)
        expected = _b64d(dk_b64)
        dk = hashlib.scrypt(
            password.encode("utf-8"), salt=salt, n=int(n), r=int(r), p=int(p), dklen=len(expected)
        )
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Admin bootstrap
# ---------------------------------------------------------------------------
def admin_exists() -> bool:
    return bool(get_setting("admin_password_hash"))


def admin_username() -> str:
    return get_setting("admin_username", "admin") or "admin"


def set_admin(username: str, password: str) -> None:
    set_setting("admin_username", username.strip() or "admin")
    set_setting("admin_password_hash", hash_password(password))
    set_setting("admin_updated_at", str(int(time.time())))


def bootstrap_admin_from_env() -> None:
    """Initial admin from env for Docker / automated installs; never overrides an existing admin."""
    if admin_exists():
        return
    password = os.environ.get("ADMIN_PASSWORD", "")
    if len(password) >= 6:
        username = os.environ.get("ADMIN_USERNAME", "admin").strip() or "admin"
        set_admin(username, password)


# ---------------------------------------------------------------------------
# Signed session cookie
# ---------------------------------------------------------------------------
def _session_secret() -> bytes:
    secret = get_setting("session_secret")
    if not secret:
        secret = secrets.token_urlsafe(48)
        set_setting("session_secret", secret)
    return secret.encode("utf-8")


def create_session(username: str) -> str:
    payload = {"u": username, "exp": int(time.time()) + config.SESSION_MAX_AGE, "n": secrets.token_hex(8)}
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    body = _b64e(raw)
    sig = hmac.new(_session_secret(), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64e(sig)}"


def verify_session(token: str | None) -> str | None:
    if not token or "." not in token:
        return None
    body, sig = token.rsplit(".", 1)
    expected = _b64e(hmac.new(_session_secret(), body.encode("ascii"), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        payload = json.loads(_b64d(body).decode("utf-8"))
    except Exception:
        return None
    if int(payload.get("exp", 0)) < int(time.time()):
        return None
    if payload.get("u") != admin_username():
        return None
    return payload.get("u")


def set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=config.SESSION_COOKIE,
        value=token,
        max_age=config.SESSION_MAX_AGE,
        httponly=True,
        samesite="strict",
        secure=False,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(config.SESSION_COOKIE, path="/")


def require_user(request: Request) -> str:
    token = request.cookies.get(config.SESSION_COOKIE)
    user = verify_session(token)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="未登录或登录已过期")
    return user
