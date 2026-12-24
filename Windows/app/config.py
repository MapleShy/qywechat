"""Application configuration and paths."""
from __future__ import annotations

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("REMINDER_DATA_DIR", str(ROOT_DIR / "data"))).expanduser().resolve()
DB_PATH = DATA_DIR / "reminder.db"
KEY_PATH = DATA_DIR / "secret.key"
MEDIA_DIR = DATA_DIR / "media"
SCRIPTS_DIR = DATA_DIR / "scripts"
TMP_DIR = DATA_DIR / "tmp"
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8765"))
WECOM_BASE_URL = os.environ.get("WECOM_BASE_URL", "https://qyapi.weixin.qq.com").rstrip("/")
UPDATE_TRIGGER_URL = os.environ.get("UPDATE_TRIGGER_URL", "").strip().rstrip("/")
UPDATE_TRIGGER_TOKEN = os.environ.get("UPDATE_TRIGGER_TOKEN", "").strip()
# Set by start.bat: open the default browser once the service is ready.
OPEN_BROWSER = os.environ.get("REMINDER_OPEN_BROWSER", "").strip().lower() in ("1", "true", "yes", "on")

APP_NAME = "企微提醒台"
APP_VERSION = "1.4.0"

LOG_RETENTION_DAYS = 7
SESSION_COOKIE = "rb_session"
SESSION_MAX_AGE = 7 * 24 * 3600

# Limits (per WeCom "消息推送" official documentation, path/91770)
LIMIT_TEXT_BYTES = 2048
LIMIT_MARKDOWN_BYTES = 4096
LIMIT_IMAGE_BYTES = 2 * 1024 * 1024
LIMIT_FILE_BYTES = 20 * 1024 * 1024
LIMIT_VOICE_BYTES = 2 * 1024 * 1024
MAX_PACK_ITEMS = 50
MAX_NEWS_ARTICLES = 8

ROBOT_RATE_LIMIT = 20
ROBOT_RATE_WINDOW = 60.0

DEFAULT_TIMEZONE = "Asia/Shanghai"
RESERVED_NAMES = {"trigger", "inputs", "vars", "nodes", "secrets", "item", "index", "loop", "now", "media"}


def ensure_dirs() -> None:
    for path in (DATA_DIR, MEDIA_DIR, SCRIPTS_DIR, TMP_DIR):
        path.mkdir(parents=True, exist_ok=True)
