"""WeCom group-robot ("消息推送") primitives: validation, payload building, rate limiting, HTTP calls."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import re
import time
import uuid
from collections import deque
from typing import Any
from urllib.parse import parse_qs, quote, urlparse, urlunparse

import httpx

from . import config
from .db import db
from .templating import TemplateError, render_text, to_text


TYPES = ["text", "markdown", "markdown_v2", "image", "news", "file", "voice", "template_card"]
TYPE_LABELS = {
    "text": "文本",
    "markdown": "Markdown",
    "markdown_v2": "Markdown V2",
    "image": "图片",
    "news": "图文",
    "file": "文件",
    "voice": "语音",
    "template_card": "模板卡片",
}


class WeComError(Exception):
    def __init__(self, message: str, response: Any = None):
        super().__init__(message)
        self.message = message
        self.response = response


# ---------------------------------------------------------------------------
# Webhook URL helpers
# ---------------------------------------------------------------------------
def extract_webhook_key(url: str) -> str:
    if not isinstance(url, str) or not url.strip():
        raise ValueError("Webhook 地址不能为空")
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Webhook 地址格式不正确，应为 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...")
    key = parse_qs(parsed.query).get("key", [""])[0].strip()
    if not key:
        raise ValueError("Webhook 地址里缺少 key 参数")
    return key


def mask_webhook_url(url: str) -> str:
    try:
        parsed = urlparse(url)
        key = parse_qs(parsed.query).get("key", [""])[0]
        masked = ("••••" + key[-4:]) if len(key) > 4 else "••••"
        query = f"key={masked}"
        return urlunparse((parsed.scheme, parsed.netloc, parsed.path, "", query, ""))
    except Exception:
        return "••••"


# ---------------------------------------------------------------------------
# Rate limiter: 20 messages / minute / robot (sliding window)
# ---------------------------------------------------------------------------
class RobotRateLimiter:
    def __init__(self, limit: int = config.ROBOT_RATE_LIMIT, window: float = config.ROBOT_RATE_WINDOW):
        self.limit = limit
        self.window = window
        self._slots: dict[str, deque[float]] = {}
        self._locks: dict[str, asyncio.Lock] = {}

    def _lock(self, robot_id: str) -> asyncio.Lock:
        if robot_id not in self._locks:
            self._locks[robot_id] = asyncio.Lock()
        return self._locks[robot_id]

    async def acquire(self, robot_id: str) -> None:
        while True:
            async with self._lock(robot_id):
                now = time.monotonic()
                dq = self._slots.setdefault(robot_id, deque())
                while dq and now - dq[0] >= self.window:
                    dq.popleft()
                if len(dq) < self.limit:
                    dq.append(now)
                    return
                wait_for = self.window - (now - dq[0]) + 0.05
            await asyncio.sleep(max(0.05, wait_for))


rate_limiter = RobotRateLimiter()


# ---------------------------------------------------------------------------
# Item normalisation / validation
# ---------------------------------------------------------------------------
def _b(value: Any) -> int:
    return len(value.encode("utf-8"))


def _clean_str_list(value: Any) -> list[str]:
    if isinstance(value, str):
        value = [v.strip() for v in value.split(",")]
    if not isinstance(value, list):
        return []
    out: list[str] = []
    for v in value:
        if v is None:
            continue
        text = str(v).strip()
        if text:
            out.append(text)
    return out


def _is_http_url(value: str) -> bool:
    try:
        p = urlparse(value)
        return p.scheme in ("http", "https") and bool(p.netloc)
    except Exception:
        return False


def _media_row(media_id: str) -> dict | None:
    if not media_id:
        return None
    with db() as conn:
        row = conn.execute("SELECT * FROM media_files WHERE id = ?", (media_id,)).fetchone()
    return dict(row) if row else None


def _validate_media(config_obj: dict, kind: str) -> tuple[dict, list[str]]:
    errors: list[str] = []
    media_ref = str(config_obj.get("media_ref") or "").strip()
    media_name = str(config_obj.get("media_name") or "").strip()
    if not media_ref:
        kind_label = {"image": "图片", "file": "文件", "voice": "语音"}.get(kind, "素材")
        return {"media_ref": "", "media_name": ""}, [f"请先上传{kind_label}"]
    row = _media_row(media_ref)
    if not row:
        return {"media_ref": media_ref, "media_name": media_name}, ["引用的素材不存在或已删除，请重新上传"]
    if row["kind"] != kind:
        errors.append("素材类型不匹配，请重新上传")
    if not media_name:
        media_name = row["filename"]
    if kind == "image":
        if row["size"] > config.LIMIT_IMAGE_BYTES:
            errors.append("图片不能超过 2MB")
    elif kind == "file":
        if row["size"] > config.LIMIT_FILE_BYTES:
            errors.append("文件不能超过 20MB")
        if row["size"] < 5:
            errors.append("文件大小必须大于 5 字节")
    elif kind == "voice":
        if row["size"] > config.LIMIT_VOICE_BYTES:
            errors.append("语音不能超过 2MB")
        if not row["filename"].lower().endswith(".amr"):
            errors.append("语音仅支持 AMR 格式（.amr）")
    return {"media_ref": media_ref, "media_name": media_name}, errors


def normalize_item(item: Any) -> tuple[dict, list[str]]:
    """Validate and normalise one message item. Returns (normalised_item, errors)."""
    errors: list[str] = []
    if not isinstance(item, dict):
        return {"id": uuid.uuid4().hex[:12], "type": "text", "config": {}}, ["消息项格式不正确"]
    msg_type = item.get("type") or item.get("msgtype") or "text"
    if msg_type not in TYPES:
        return {"id": item.get("id") or uuid.uuid4().hex[:12], "type": "text", "config": {}}, [f"不支持的消息类型：{msg_type}"]
    raw = item.get("config") if isinstance(item.get("config"), dict) else {}
    item_id = str(item.get("id") or uuid.uuid4().hex[:12])
    out_config: dict[str, Any] = {}

    if msg_type == "text":
        content = str(raw.get("content") or "")
        mentioned = _clean_str_list(raw.get("mentioned_list"))
        mobile = _clean_str_list(raw.get("mentioned_mobile_list"))
        if not content.strip():
            errors.append("文本消息内容不能为空")
        elif _b(content) > config.LIMIT_TEXT_BYTES:
            errors.append(f"文本消息不能超过 {config.LIMIT_TEXT_BYTES} 字节（当前 {_b(content)} 字节）")
        out_config = {"content": content, "mentioned_list": mentioned, "mentioned_mobile_list": mobile}

    elif msg_type in ("markdown", "markdown_v2"):
        content = str(raw.get("content") or "")
        if not content.strip():
            errors.append("Markdown 内容不能为空")
        elif _b(content) > config.LIMIT_MARKDOWN_BYTES:
            errors.append(f"Markdown 不能超过 {config.LIMIT_MARKDOWN_BYTES} 字节（当前 {_b(content)} 字节）")
        out_config = {"content": content}

    elif msg_type in ("image", "file", "voice"):
        out_config, media_errors = _validate_media(raw, msg_type)
        errors.extend(media_errors)

    elif msg_type == "news":
        articles_raw = raw.get("articles")
        if not isinstance(articles_raw, list) or not articles_raw:
            errors.append("图文消息至少需要 1 篇文章")
            articles_raw = []
        if len(articles_raw) > config.MAX_NEWS_ARTICLES:
            errors.append(f"图文消息最多 {config.MAX_NEWS_ARTICLES} 篇")
        articles: list[dict] = []
        for idx, article in enumerate(articles_raw[: config.MAX_NEWS_ARTICLES], start=1):
            if not isinstance(article, dict):
                errors.append(f"第 {idx} 篇图文格式不正确")
                continue
            title = str(article.get("title") or "").strip()
            description = str(article.get("description") or "")
            url = str(article.get("url") or "").strip()
            picurl = str(article.get("picurl") or "").strip()
            if not title:
                errors.append(f"第 {idx} 篇图文缺少标题")
            elif _b(title) > 128:
                errors.append(f"第 {idx} 篇图文标题不能超过 128 字节")
            if description and _b(description) > 512:
                errors.append(f"第 {idx} 篇图文描述不能超过 512 字节")
            if not url:
                errors.append(f"第 {idx} 篇图文缺少跳转链接 url")
            elif not _is_http_url(url):
                errors.append(f"第 {idx} 篇图文 url 必须是 http/https 地址")
            if picurl and not _is_http_url(picurl):
                errors.append(f"第 {idx} 篇图文 picurl 必须是 http/https 地址")
            articles.append({"title": title, "description": description, "url": url, "picurl": picurl})
        out_config = {"articles": articles}

    elif msg_type == "template_card":
        card_json = raw.get("card_json")
        if isinstance(card_json, dict):
            card = card_json
        else:
            card_json = str(card_json or "").strip()
            card = None
            if not card_json:
                errors.append("模板卡片 JSON 不能为空")
            else:
                try:
                    card = json.loads(card_json)
                except Exception as exc:
                    errors.append(f"模板卡片 JSON 解析失败：{exc}")
        if isinstance(card, dict):
            card_type = card.get("card_type")
            if card_type not in ("text_notice", "news_notice"):
                errors.append(
                    "群机器人消息推送仅支持 text_notice / news_notice 两种模板卡片；"
                    "button_interaction / vote_interaction / multiple_interaction 需要回调，群机器人不支持"
                )
            main_title = card.get("main_title") if isinstance(card.get("main_title"), dict) else {}
            if card_type == "text_notice":
                if not (str(main_title.get("title") or "").strip() or str(card.get("sub_title_text") or "").strip()):
                    errors.append("text_notice 模板卡片必须填写 main_title.title 或 sub_title_text")
            if card_type == "news_notice":
                if not str(main_title.get("title") or "").strip():
                    errors.append("news_notice 模板卡片必须填写 main_title.title")
                card_image = card.get("card_image") if isinstance(card.get("card_image"), dict) else {}
                if not str(card_image.get("url") or "").strip():
                    errors.append("news_notice 模板卡片必须填写 card_image.url")
                ratio = card_image.get("aspect_ratio")
                if ratio is not None and ratio != "":
                    try:
                        ratio_f = float(ratio)
                        if not (1.3 <= ratio_f <= 2.25):
                            errors.append("card_image.aspect_ratio 必须在 1.3 到 2.25 之间")
                    except (TypeError, ValueError):
                        errors.append("card_image.aspect_ratio 必须是数字")
            card_action = card.get("card_action")
            if not isinstance(card_action, dict) or card_action.get("type") not in (1, 2):
                errors.append("模板卡片必须填写 card_action，且 type 为 1（跳转 URL）或 2（打开小程序）")
            else:
                if card_action.get("type") == 1 and not str(card_action.get("url") or "").strip():
                    errors.append("card_action.type=1 时必须填写 card_action.url")
                if card_action.get("type") == 2 and not str(card_action.get("appid") or "").strip():
                    errors.append("card_action.type=2 时必须填写 card_action.appid")
            if not isinstance(card_json, str):
                card_json = json.dumps(card, ensure_ascii=False, separators=(",", ":"))
        out_config = {"card_json": card_json if isinstance(card_json, str) else ""}

    return {"id": item_id, "type": msg_type, "config": out_config}, errors


def validate_pack_payload(items: Any, variables: Any) -> tuple[list[dict], list[dict], list[str]]:
    """Validate a message pack's items and variables. Returns normalised copies + errors."""
    errors: list[str] = []
    norm_vars: list[dict] = []
    if variables is None:
        variables = []
    if not isinstance(variables, list):
        errors.append("变量定义必须是数组")
        variables = []
    seen: set[str] = set()
    for idx, var in enumerate(variables, start=1):
        if not isinstance(var, dict):
            errors.append(f"第 {idx} 个变量格式不正确")
            continue
        name = str(var.get("name") or "").strip()
        if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", name):
            errors.append(f"变量名「{name}」不合法：只能使用字母、数字、下划线且不能以数字开头")
            continue
        if name in config.RESERVED_NAMES:
            errors.append(f"变量名「{name}」是系统保留名，请更换")
            continue
        if name in seen:
            errors.append(f"变量名「{name}」重复")
            continue
        seen.add(name)
        norm_vars.append(
            {
                "name": name,
                "label": str(var.get("label") or name).strip() or name,
                "default": str(var.get("default") if var.get("default") is not None else ""),
                "required": bool(var.get("required", False)),
            }
        )

    if not isinstance(items, list) or not items:
        errors.append("消息包里至少要有一条消息")
        items = []
    if len(items) > config.MAX_PACK_ITEMS:
        errors.append(f"一个消息包最多 {config.MAX_PACK_ITEMS} 条消息（当前 {len(items)} 条）")
    norm_items: list[dict] = []
    for idx, item in enumerate(items, start=1):
        norm, item_errors = normalize_item(item)
        prefix = f"第 {idx} 条消息（{TYPE_LABELS.get(norm['type'], norm['type'])}）："
        errors.extend(prefix + e for e in item_errors)
        norm_items.append(norm)
    return norm_items, norm_vars, errors


# ---------------------------------------------------------------------------
# Payload preparation and HTTP
# ---------------------------------------------------------------------------
def _render_config_for_item(item: dict, ctx: dict) -> tuple[dict, list[str]]:
    """Render templates inside an item's config; returns a new item ready for normalize_item()."""
    msg_type = item["type"]
    raw = item.get("config") or {}
    rendered: dict[str, Any] = {}
    if msg_type == "text":
        rendered = {
            "content": render_text(raw.get("content", ""), ctx),
            "mentioned_list": [render_text(v, ctx) for v in raw.get("mentioned_list", [])],
            "mentioned_mobile_list": [render_text(v, ctx) for v in raw.get("mentioned_mobile_list", [])],
        }
    elif msg_type in ("markdown", "markdown_v2"):
        rendered = {"content": render_text(raw.get("content", ""), ctx)}
    elif msg_type in ("image", "file", "voice"):
        rendered = {"media_ref": render_text(raw.get("media_ref", ""), ctx).strip(), "media_name": raw.get("media_name", "")}
    elif msg_type == "news":
        articles = []
        for a in raw.get("articles", []):
            articles.append(
                {
                    "title": render_text(a.get("title", ""), ctx),
                    "description": render_text(a.get("description", ""), ctx),
                    "url": render_text(a.get("url", ""), ctx).strip(),
                    "picurl": render_text(a.get("picurl", ""), ctx).strip(),
                }
            )
        rendered = {"articles": articles}
    elif msg_type == "template_card":
        rendered = {"card_json": render_text(raw.get("card_json", ""), ctx)}
    return {"id": item.get("id") or uuid.uuid4().hex[:12], "type": msg_type, "config": rendered}, []


def render_item(item: dict, ctx: dict) -> dict:
    """Render {{ ... }} templates inside an item's config (no validation)."""
    try:
        rendered, _ = _render_config_for_item(item, ctx)
    except TemplateError as exc:
        raise WeComError(str(exc))
    return rendered


def _media_path(row: dict) -> str:
    return os.path.join(str(config.MEDIA_DIR), row["stored_name"])


async def _upload_media(key: str, kind: str, row: dict) -> tuple[str, dict, int]:
    if "://" in key:  # defensive: callers normally pass the bare key
        key = extract_webhook_key(key)
    path = _media_path(row)
    if not os.path.exists(path):
        raise WeComError("素材文件在服务器上丢失，请重新上传")
    with open(path, "rb") as fh:
        data = fh.read()
    url = f"{config.WECOM_BASE_URL}/cgi-bin/webhook/upload_media?key={quote(key, safe='')}&type={quote(kind)}"
    started = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=10.0)) as client:
            resp = await client.post(
                url,
                files={"media": (row["filename"], data, "application/octet-stream")},
            )
    except httpx.HTTPError as exc:
        raise WeComError(f"上传素材到企业微信失败：{exc}") from exc
    duration = int((time.monotonic() - started) * 1000)
    try:
        body = resp.json()
    except Exception:
        raise WeComError(f"上传素材接口返回异常（HTTP {resp.status_code}）", {"status_code": resp.status_code, "text": resp.text[:500]})
    if body.get("errcode") != 0 or not body.get("media_id"):
        raise WeComError(f"上传素材失败：errcode={body.get('errcode')} errmsg={body.get('errmsg')}", body)
    return body["media_id"], body, duration


async def prepare_item_request(item: dict, ctx: dict, robot_key: str, *, render: bool = True) -> tuple[dict, dict, int]:
    """Validate and build (wecom_payload, log_request, extra_duration_ms).

    render=True renders {{ ... }} templates with ctx (message packs / workflows);
    render=False treats every string as literal text (instant messages).
    """
    if render:
        try:
            rendered, _ = _render_config_for_item(item, ctx)
        except TemplateError as exc:
            raise WeComError(str(exc))
    else:
        rendered = {"id": item.get("id") or uuid.uuid4().hex[:12], "type": item.get("type"), "config": item.get("config") or {}}
    norm, errors = normalize_item(rendered)
    if errors:
        raise WeComError("；".join(errors))
    msg_type = norm["type"]
    c = norm["config"]
    log_request: dict[str, Any]
    payload: dict[str, Any]
    extra_ms = 0

    if msg_type == "text":
        payload = {"msgtype": "text", "text": {"content": c["content"]}}
        if c.get("mentioned_list"):
            payload["text"]["mentioned_list"] = c["mentioned_list"]
        if c.get("mentioned_mobile_list"):
            payload["text"]["mentioned_mobile_list"] = c["mentioned_mobile_list"]
        log_request = payload

    elif msg_type in ("markdown", "markdown_v2"):
        payload = {"msgtype": msg_type, msg_type: {"content": c["content"]}}
        log_request = payload

    elif msg_type == "image":
        row = _media_row(c["media_ref"])
        if not row:
            raise WeComError("图片素材不存在或已删除")
        path = _media_path(row)
        try:
            with open(path, "rb") as fh:
                data = fh.read()
        except OSError as exc:
            raise WeComError(f"读取图片素材失败：{exc}") from exc
        if len(data) > config.LIMIT_IMAGE_BYTES:
            raise WeComError("图片不能超过 2MB")
        payload = {
            "msgtype": "image",
            "image": {"base64": base64.b64encode(data).decode("ascii"), "md5": hashlib.md5(data).hexdigest()},
        }
        log_request = {
            "msgtype": "image",
            "image": {"base64": f"<base64 {len(data)} bytes>", "md5": payload["image"]["md5"], "filename": row["filename"]},
        }

    elif msg_type in ("file", "voice"):
        row = _media_row(c["media_ref"])
        if not row:
            raise WeComError("素材不存在或已删除")
        upload_type = "file" if msg_type == "file" else "voice"
        media_id, up_body, up_ms = await _upload_media(robot_key, upload_type, row)
        extra_ms += up_ms
        payload = {"msgtype": msg_type, msg_type: {"media_id": media_id}}
        log_request = {
            "msgtype": msg_type,
            msg_type: {"media_id": media_id},
            "_upload": {"type": upload_type, "filename": row["filename"], "size": row["size"]},
        }

    elif msg_type == "news":
        payload = {"msgtype": "news", "news": {"articles": c["articles"]}}
        log_request = payload

    elif msg_type == "template_card":
        try:
            card = json.loads(c["card_json"])
        except Exception as exc:
            raise WeComError(f"模板卡片 JSON 解析失败：{exc}") from exc
        payload = {"msgtype": "template_card", "template_card": card}
        log_request = payload

    else:  # pragma: no cover
        raise WeComError(f"不支持的消息类型：{msg_type}")

    return payload, log_request, extra_ms


async def post_webhook_send(robot_key: str, payload: dict) -> tuple[dict, int]:
    if "://" in robot_key:  # defensive: callers normally pass the bare key
        robot_key = extract_webhook_key(robot_key)
    url = f"{config.WECOM_BASE_URL}/cgi-bin/webhook/send?key={quote(robot_key, safe='')}"
    started = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(25.0, connect=10.0)) as client:
            resp = await client.post(url, json=payload)
    except httpx.HTTPError as exc:
        raise WeComError(f"请求企业微信失败：{exc}") from exc
    duration = int((time.monotonic() - started) * 1000)
    try:
        body = resp.json()
    except Exception:
        raise WeComError(f"企业微信返回非 JSON（HTTP {resp.status_code}）", {"status_code": resp.status_code, "text": resp.text[:500]})
    if resp.status_code >= 400 or body.get("errcode") != 0:
        errcode = body.get("errcode")
        errmsg = body.get("errmsg") or f"HTTP {resp.status_code}"
        message = f"企业微信返回错误：errcode={errcode} errmsg={errmsg}"
        if errcode == 93000:
            message += "（Webhook key 无效：机器人已被删除或重置，或复制的不是群机器人「消息推送」的完整地址，请重新复制并编辑机器人）"
        elif errcode == 45009:
            message += "（该机器人发送太频繁，超过每分钟 20 条上限，请稍后再试）"
        raise WeComError(message, body)
    return body, duration


def bot_text_payload(content: str, mentioned_list: list[str] | None = None) -> dict:
    payload: dict[str, Any] = {"msgtype": "text", "text": {"content": content}}
    if mentioned_list:
        payload["text"]["mentioned_list"] = mentioned_list
    return payload
