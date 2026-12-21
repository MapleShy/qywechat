"""Robots, message packs, summary, manual/workflow sending."""
from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime
from typing import Any

from . import config
from .db import db, utcnow_iso
from .security import decrypt_text, encrypt_text
from .templating import TemplateError, redact, render_text, to_text, truncate_for_log
from . import wecom
from .wecom import WeComError


class PackError(ValueError):
    pass


# ---------------------------------------------------------------------------
# Robots
# ---------------------------------------------------------------------------
def robot_public(row: dict | Any) -> dict:
    row = dict(row)
    try:
        url = decrypt_text(row["webhook_enc"])
        masked = wecom.mask_webhook_url(url)
        tail = url[-4:] if len(url) >= 4 else "****"
    except Exception:
        masked = "（无法解密，请重新填写 Webhook）"
        tail = ""
    return {
        "id": row["id"],
        "name": row["name"],
        "enabled": bool(row["enabled"]),
        "note": row.get("note", ""),
        "webhook_masked": masked,
        "webhook_tail": tail,
        "has_webhook": True,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def get_robot_row(robot_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM robots WHERE id = ?", (robot_id,)).fetchone()
    return dict(row) if row else None


def get_robot_webhook(row: dict) -> str:
    """Return the robot's webhook *key* (not the full URL); stored value is the full URL."""
    url = decrypt_text(row["webhook_enc"])
    return wecom.extract_webhook_key(url)


def list_robots_public() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT * FROM robots ORDER BY created_at ASC").fetchall()
    return [robot_public(r) for r in rows]


def create_robot(name: str, webhook_url: str, note: str = "", enabled: bool = True) -> dict:
    name = (name or "").strip()
    if not name:
        raise ValueError("机器人名称不能为空")
    if len(name) > 60:
        raise ValueError("机器人名称不能超过 60 个字符")
    wecom.extract_webhook_key(webhook_url)  # validates
    now = utcnow_iso()
    rid = uuid.uuid4().hex[:12]
    enc = encrypt_text(webhook_url.strip())
    with db() as conn:
        conn.execute(
            "INSERT INTO robots(id, name, webhook_enc, enabled, note, created_at, updated_at) VALUES(?,?,?,?,?,?,?)",
            (rid, name, enc, 1 if enabled else 0, (note or "").strip()[:300], now, now),
        )
        row = conn.execute("SELECT * FROM robots WHERE id = ?", (rid,)).fetchone()
    return robot_public(row)


def update_robot(robot_id: str, data: dict) -> dict:
    row = get_robot_row(robot_id)
    if not row:
        raise KeyError("机器人不存在")
    name = str(data.get("name", row["name"])).strip()
    if not name:
        raise ValueError("机器人名称不能为空")
    if len(name) > 60:
        raise ValueError("机器人名称不能超过 60 个字符")
    note = str(data.get("note", row.get("note", ""))).strip()[:300]
    enabled = 1 if data.get("enabled", bool(row["enabled"])) else 0
    enc = row["webhook_enc"]
    webhook_url = data.get("webhook_url")
    if isinstance(webhook_url, str) and webhook_url.strip():
        wecom.extract_webhook_key(webhook_url.strip())
        enc = encrypt_text(webhook_url.strip())
    now = utcnow_iso()
    with db() as conn:
        conn.execute(
            "UPDATE robots SET name=?, webhook_enc=?, enabled=?, note=?, updated_at=? WHERE id=?",
            (name, enc, enabled, note, now, robot_id),
        )
        row = conn.execute("SELECT * FROM robots WHERE id = ?", (robot_id,)).fetchone()
    return robot_public(row)


def delete_robot(robot_id: str) -> None:
    if not get_robot_row(robot_id):
        raise KeyError("机器人不存在")
    used = workflows_using_robot(robot_id)
    if used:
        raise PackError(f"机器人正被工作流使用：{'、'.join(used)}，请先修改工作流")
    with db() as conn:
        conn.execute("DELETE FROM robots WHERE id = ?", (robot_id,))


# ---------------------------------------------------------------------------
# Workflow usage lookups
# ---------------------------------------------------------------------------
def _iter_workflows():
    with db() as conn:
        rows = conn.execute("SELECT id, name, definition_json FROM workflows").fetchall()
    for row in rows:
        try:
            definition = json.loads(row["definition_json"])
        except Exception:
            definition = {"nodes": []}
        yield row["id"], row["name"], definition


def workflows_using_pack(pack_id: str) -> list[str]:
    names: list[str] = []
    for _, name, definition in _iter_workflows():
        for node in definition.get("nodes", []):
            if node.get("type") == "send_message" and (node.get("config") or {}).get("pack_id") == pack_id:
                names.append(name)
                break
    return names


def workflows_using_robot(robot_id: str) -> list[str]:
    names: list[str] = []
    for _, name, definition in _iter_workflows():
        for node in definition.get("nodes", []):
            cfg = node.get("config") or {}
            if node.get("type") == "send_message" and robot_id in (cfg.get("robot_ids") or []):
                names.append(name)
                break
    return names


def workflows_using_script(script_id: str) -> list[str]:
    names: list[str] = []
    for _, name, definition in _iter_workflows():
        for node in definition.get("nodes", []):
            if node.get("type") == "script" and (node.get("config") or {}).get("script_id") == script_id:
                names.append(name)
                break
    return names


# ---------------------------------------------------------------------------
# Message packs
# ---------------------------------------------------------------------------
def pack_public_summary(row: dict | Any) -> dict:
    row = dict(row)
    try:
        items = json.loads(row["items_json"])
    except Exception:
        items = []
    try:
        variables = json.loads(row["variables_json"])
    except Exception:
        variables = []
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "item_count": len(items),
        "types": [i.get("type") for i in items],
        "variable_count": len(variables),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def pack_public(row: dict | Any) -> dict:
    row = dict(row)
    out = pack_public_summary(row)
    out["items"] = json.loads(row["items_json"])
    out["variables"] = json.loads(row["variables_json"])
    return out


def get_pack_row(pack_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM message_packs WHERE id = ?", (pack_id,)).fetchone()
    return dict(row) if row else None


def list_packs() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT * FROM message_packs ORDER BY updated_at DESC").fetchall()
    return [pack_public_summary(r) for r in rows]


def save_pack(pack_id: str | None, data: dict) -> dict:
    name = str(data.get("name") or "").strip()
    if not name:
        raise PackError("消息包名称不能为空")
    if len(name) > 80:
        raise PackError("消息包名称不能超过 80 个字符")
    norm_items, norm_vars, errors = wecom.validate_pack_payload(data.get("items"), data.get("variables"))
    if errors:
        raise PackError("；".join(errors))
    description = str(data.get("description") or "").strip()[:500]
    items_json = json.dumps(norm_items, ensure_ascii=False)
    vars_json = json.dumps(norm_vars, ensure_ascii=False)
    now = utcnow_iso()
    with db() as conn:
        if pack_id:
            exists = conn.execute("SELECT id FROM message_packs WHERE id = ?", (pack_id,)).fetchone()
            if not exists:
                raise KeyError("消息包不存在")
            conn.execute(
                "UPDATE message_packs SET name=?, description=?, items_json=?, variables_json=?, updated_at=? WHERE id=?",
                (name, description, items_json, vars_json, now, pack_id),
            )
        else:
            pack_id = uuid.uuid4().hex[:12]
            conn.execute(
                "INSERT INTO message_packs(id, name, description, items_json, variables_json, created_at, updated_at) VALUES(?,?,?,?,?,?,?)",
                (pack_id, name, description, items_json, vars_json, now, now),
            )
        row = conn.execute("SELECT * FROM message_packs WHERE id = ?", (pack_id,)).fetchone()
    return pack_public(row)


def delete_pack(pack_id: str) -> None:
    if not get_pack_row(pack_id):
        raise KeyError("消息包不存在")
    used = workflows_using_pack(pack_id)
    if used:
        raise PackError(f"消息包正被工作流使用：{'、'.join(used)}，请先修改工作流")
    with db() as conn:
        conn.execute("DELETE FROM message_packs WHERE id = ?", (pack_id,))


def build_pack_context(pack: dict, values: dict | None, strict: bool = True) -> dict:
    values = values if isinstance(values, dict) else {}
    ctx: dict[str, Any] = {}
    for var in pack.get("variables") or []:
        name = var.get("name")
        if not name:
            continue
        raw = values.get(name)
        text = to_text(raw).strip() if raw is not None and raw != "" else str(var.get("default") or "")
        if strict and var.get("required") and not text.strip():
            raise PackError(f"缺少必填变量：{var.get('label') or name}")
        ctx[name] = text
    ctx["vars"] = {k: v for k, v in ctx.items() if not k.startswith("__")}
    ctx["now"] = utcnow_iso()
    return ctx


def pack_variables_used_by_media(pack_rows: list[dict], media_id: str) -> list[str]:
    names: list[str] = []
    for row in pack_rows:
        for item in json.loads(row["items_json"]):
            if (item.get("config") or {}).get("media_ref") == media_id:
                names.append(row["name"])
                break
    return names


# ---------------------------------------------------------------------------
# Sending
# ---------------------------------------------------------------------------
def _insert_push_log(
    *,
    run_id: str | None,
    source: str,
    robot_id: str,
    robot_name: str,
    pack_id: str | None,
    pack_name: str,
    item_index: int,
    msgtype: str,
    status: str,
    request: Any,
    response: Any,
    error: str | None,
    duration_ms: int,
    created_at: str,
    secret_values: list[str] | None = None,
) -> str:
    log_id = uuid.uuid4().hex[:14]
    if secret_values:
        request = redact(request, secret_values)
        response = redact(response, secret_values)
        if error:
            for s in secret_values:
                error = error.replace(s, "••••••")
    request_txt = json.dumps(truncate_for_log(request), ensure_ascii=False, default=str) if request is not None else None
    response_txt = json.dumps(truncate_for_log(response), ensure_ascii=False, default=str) if response is not None else None
    with db() as conn:
        conn.execute(
            "INSERT INTO push_logs(id, run_id, source, robot_id, robot_name, pack_id, pack_name, item_index, msgtype, status, "
            "request_json, response_json, error, duration_ms, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                log_id,
                run_id,
                source,
                robot_id,
                robot_name,
                pack_id,
                pack_name,
                item_index,
                msgtype,
                status,
                request_txt,
                response_txt,
                error,
                duration_ms,
                created_at,
            ),
        )
    return log_id


async def _resolve_send_robots(robot_ids: Any) -> list[dict]:
    if not isinstance(robot_ids, list) or not robot_ids:
        raise PackError("请至少选择一个群机器人")
    # De-duplicate while keeping order
    seen: set[str] = set()
    ordered_ids = [rid for rid in robot_ids if not (rid in seen or seen.add(rid))]
    robots: list[dict] = []
    for rid in ordered_ids:
        row = get_robot_row(rid)
        if not row:
            raise PackError("所选机器人不存在，请刷新页面")
        if not row["enabled"]:
            raise PackError(f"机器人「{row['name']}」已停用，请先启用或取消选择")
        try:
            key = get_robot_webhook(row)
        except Exception:
            raise PackError(f"机器人「{row['name']}」的 Webhook 无法解析，请重新填写")
        robots.append({"row": row, "key": key})
    return robots


async def send_pack(
    pack_row: dict,
    robot_ids: list[str],
    values: dict | None = None,
    *,
    source: str = "manual",
    run_id: str | None = None,
    secret_values: list[str] | None = None,
) -> dict:
    """Send every message item in a pack to each selected robot sequentially. Returns detailed results."""
    pack = pack_public(pack_row)
    robots = await _resolve_send_robots(robot_ids)

    ctx = build_pack_context(pack, values, strict=True)
    items = pack["items"]
    if not items:
        raise PackError("消息包为空")

    results: list[dict] = []
    total_ok = 0
    total_failed = 0
    for robot in robots:
        row = robot["row"]
        key = robot["key"]
        robot_result = {"robot_id": row["id"], "robot_name": row["name"], "ok": True, "items": []}
        for idx, item in enumerate(items):
            msg_type = item.get("type", "")
            started = utcnow_iso()
            log_request: Any = None
            status = "failed"
            error: str | None = None
            response: Any = None
            duration_ms = 0
            log_id: str | None = None
            try:
                payload, log_request, extra_ms = await wecom.prepare_item_request(item, ctx, key)
                await wecom.rate_limiter.acquire(row["id"])
                resp_body, send_ms = await wecom.post_webhook_send(key, payload)
                status = "success"
                response = resp_body
                duration_ms = send_ms + extra_ms
            except WeComError as exc:
                error = exc.message
                response = exc.response
                duration_ms = 0
            except TemplateError as exc:
                error = str(exc)
            except Exception as exc:  # keep sending the rest so partial results are visible
                error = f"内部错误：{exc}"
            log_id = _insert_push_log(
                run_id=run_id,
                source=source,
                robot_id=row["id"],
                robot_name=row["name"],
                pack_id=pack["id"],
                pack_name=pack["name"],
                item_index=idx,
                msgtype=msg_type,
                status=status,
                request=log_request,
                response=response,
                error=error,
                duration_ms=duration_ms,
                created_at=started,
                secret_values=secret_values,
            )
            item_result = {
                "index": idx,
                "type": msg_type,
                "status": status,
                "error": error,
                "log_id": log_id,
                "duration_ms": duration_ms,
            }
            robot_result["items"].append(item_result)
            if status == "success":
                total_ok += 1
            else:
                total_failed += 1
                robot_result["ok"] = False
        results.append(robot_result)

    return {
        "ok": total_failed == 0,
        "pack_id": pack["id"],
        "pack_name": pack["name"],
        "sent": total_ok,
        "failed": total_failed,
        "results": results,
    }


async def _deliver_single(
    item: dict,
    robots: list[dict],
    ctx: dict,
    *,
    render: bool,
    source: str,
    pack_name: str,
    run_id: str | None = None,
    secret_values: list[str] | None = None,
) -> dict:
    """Send one message item to every robot in order and write push logs."""
    msg_type = str(item.get("type") or "")
    started = utcnow_iso()
    results: list[dict] = []
    total_ok = 0
    total_failed = 0
    for robot in robots:
        row = robot["row"]
        key = robot["key"]
        log_request: Any = None
        response: Any = None
        error: str | None = None
        status = "failed"
        duration_ms = 0
        try:
            payload, log_request, extra_ms = await wecom.prepare_item_request(item, ctx, key, render=render)
            await wecom.rate_limiter.acquire(row["id"])
            resp_body, send_ms = await wecom.post_webhook_send(key, payload)
            status = "success"
            response = resp_body
            duration_ms = send_ms + extra_ms
        except WeComError as exc:
            error = exc.message
            response = exc.response
        except TemplateError as exc:
            error = str(exc)
        except Exception as exc:  # keep sending to the remaining robots
            error = f"内部错误：{exc}"
        log_id = _insert_push_log(
            run_id=run_id,
            source=source,
            robot_id=row["id"],
            robot_name=row["name"],
            pack_id=None,
            pack_name=pack_name,
            item_index=0,
            msgtype=msg_type,
            status=status,
            request=log_request,
            response=response,
            error=error,
            duration_ms=duration_ms,
            created_at=started,
            secret_values=secret_values,
        )
        if status == "success":
            total_ok += 1
        else:
            total_failed += 1
        results.append(
            {
                "robot_id": row["id"],
                "robot_name": row["name"],
                "ok": status == "success",
                "msgtype": msg_type,
                "status": status,
                "error": error,
                "log_id": log_id,
                "duration_ms": duration_ms,
            }
        )
    return {"ok": total_failed == 0, "sent": total_ok, "failed": total_failed, "results": results}


async def send_instant(msg_type: str, config_obj: Any, robot_ids: list[str]) -> dict:
    """Send one ad-hoc message (not saved anywhere) to the selected robots. Strings are literal, no templates."""
    if not isinstance(msg_type, str) or not msg_type.strip():
        raise PackError("请选择消息类型")
    msg_type = msg_type.strip()
    if not isinstance(config_obj, dict):
        config_obj = {}
    robots = await _resolve_send_robots(robot_ids)
    norm, errors = wecom.normalize_item({"type": msg_type, "config": config_obj})
    if errors:
        raise PackError("；".join(errors))
    return await _deliver_single(norm, robots, {}, render=False, source="instant", pack_name="即时消息")


async def send_inline(
    item: Any,
    robot_ids: list[str],
    ctx: dict | None = None,
    *,
    source: str = "workflow",
    run_id: str | None = None,
    secret_values: list[str] | None = None,
) -> dict:
    """Send a single message built inline in a workflow node; templates ({{ ... }}) are rendered."""
    if not isinstance(item, dict) or not isinstance(item.get("type"), str) or not item["type"].strip():
        raise PackError("请选择内联消息类型")
    if item["type"] not in wecom.TYPES:
        raise PackError(f"不支持的消息类型：{item['type']}")
    if not isinstance(item.get("config"), dict):
        raise PackError("内联消息内容格式不正确")
    ctx = ctx if isinstance(ctx, dict) else {}
    robots = await _resolve_send_robots(robot_ids)
    # Pre-render + validate once so template/validation errors never reach any group.
    try:
        rendered = wecom.render_item(item, ctx)
    except WeComError as exc:
        raise PackError(exc.message)
    _, errors = wecom.normalize_item(rendered)
    if errors:
        raise PackError("；".join(errors))
    return await _deliver_single(
        item,
        robots,
        ctx,
        render=True,
        source=source,
        pack_name="流程内消息",
        run_id=run_id,
        secret_values=secret_values,
    )


async def send_test_robot(robot_id: str) -> dict:
    row = get_robot_row(robot_id)
    if not row:
        raise KeyError("机器人不存在")
    if not row["enabled"]:
        raise PackError("机器人已停用，请先启用")
    try:
        key = get_robot_webhook(row)
    except Exception:
        raise PackError("该机器人的 Webhook 无法解析，请在“编辑”里重新填写完整地址")
    content = f"【{config.APP_NAME}】通道测试成功 ✅\n时间：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n这是一条测试消息，说明 Webhook 可用。"
    payload = wecom.bot_text_payload(content)
    created = utcnow_iso()
    try:
        await wecom.rate_limiter.acquire(row["id"])
        body, ms = await wecom.post_webhook_send(key, payload)
        log_id = _insert_push_log(
            run_id=None, source="test", robot_id=row["id"], robot_name=row["name"], pack_id=None, pack_name="通道测试",
            item_index=0, msgtype="text", status="success", request=payload, response=body, error=None,
            duration_ms=ms, created_at=created, secret_values=None,
        )
        return {"ok": True, "log_id": log_id, "duration_ms": ms, "response": body}
    except WeComError as exc:
        log_id = _insert_push_log(
            run_id=None, source="test", robot_id=row["id"], robot_name=row["name"], pack_id=None, pack_name="通道测试",
            item_index=0, msgtype="text", status="failed", request=payload, response=exc.response, error=exc.message,
            duration_ms=0, created_at=created, secret_values=None,
        )
        return {"ok": False, "log_id": log_id, "error": exc.message, "response": exc.response}


# ---------------------------------------------------------------------------
# Markdown summary (preview / copy only, never sent automatically)
# ---------------------------------------------------------------------------
def build_pack_summary(pack: dict, values: dict | None = None) -> str:
    pack = pack if "items" in pack else pack_public(pack)
    ctx = build_pack_context(pack, values, strict=False)
    name = pack.get("name") or "未命名消息包"
    lines: list[str] = [f"# {name} · 消息摘要", "", "> 仅用于预览和复制；实际发送仍按消息包内各条消息的原生类型依次发送。", ""]
    for idx, item in enumerate(pack.get("items") or [], start=1):
        msg_type = item.get("type", "")
        c = item.get("config") or {}
        lines.append(f"## {idx}. {wecom.TYPE_LABELS.get(msg_type, msg_type)}")
        lines.append("")
        try:
            if msg_type == "text":
                lines.append(render_text(c.get("content", ""), ctx))
                mentions = [render_text(v, ctx) for v in c.get("mentioned_list", [])]
                if mentions:
                    lines.append("")
                    lines.append("提醒成员：" + "、".join(f"@{m}" for m in mentions))
            elif msg_type in ("markdown", "markdown_v2"):
                lines.append(render_text(c.get("content", ""), ctx))
            elif msg_type == "image":
                lines.append(f"*[原生图片消息]* {c.get('media_name') or '图片'}")
            elif msg_type == "file":
                lines.append(f"*[原生文件消息]* {c.get('media_name') or '文件'}")
            elif msg_type == "voice":
                lines.append(f"*[原生语音消息]* {c.get('media_name') or '语音'}")
            elif msg_type == "news":
                for a in c.get("articles", []):
                    title = render_text(a.get("title", ""), ctx)
                    url = render_text(a.get("url", ""), ctx)
                    desc = render_text(a.get("description", ""), ctx)
                    lines.append(f"- [{title}]({url})" + (f" — {desc}" if desc else ""))
            elif msg_type == "template_card":
                card_raw = render_text(c.get("card_json", ""), ctx)
                try:
                    card = json.loads(card_raw)
                except Exception:
                    lines.append("*[模板卡片 JSON 无法解析]*")
                    card = {}
                main_title = card.get("main_title") if isinstance(card.get("main_title"), dict) else {}
                title = main_title.get("title") or ""
                desc = main_title.get("desc") or ""
                lines.append(f"**{title or '模板卡片'}**（{card.get('card_type', 'template_card')}）")
                if desc:
                    lines.append("")
                    lines.append(desc)
                if card.get("sub_title_text"):
                    lines.append("")
                    lines.append(str(card["sub_title_text"]))
                action = card.get("card_action") if isinstance(card.get("card_action"), dict) else {}
                if action.get("url"):
                    lines.append("")
                    lines.append(f"跳转链接：{action['url']}")
        except Exception as exc:
            lines.append(f"*[渲染失败：{exc}]*")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"
