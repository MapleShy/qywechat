"""Workflow validation, execution engine, run management and scheduling helpers."""
from __future__ import annotations

import asyncio
import json
import re
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from croniter import croniter

from . import config, messaging, wecom
from .db import db, to_iso, utcnow, utcnow_iso
from .messaging import PackError, build_pack_summary, get_pack_row, pack_public, send_inline, send_pack
from .script_runner import run_script_file
from .scripts_store import ScriptError, get_script_row
from .security import decrypt_text
from .templating import (
    TemplateError,
    eval_expr,
    is_exact_expr,
    parse_operand,
    redact,
    render_text,
    render_value,
    to_text,
    truncate_for_log,
)

NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
MAX_STEPS = 5000
MAX_LOOP_ITERATIONS = 500
MAX_DELAY_SECONDS = 4 * 60 * 60


def _plain_number(value: Any) -> Any:
    """Keep integral numbers as int so templates compare/serialize cleanly (1, not 1.0)."""
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _loop_number(raw: Any, default: Any, label: str) -> Any:
    if raw is None or (isinstance(raw, str) and raw.strip() == ""):
        return default
    try:
        num = float(raw)
    except (TypeError, ValueError):
        raise ValueError(f"{label}必须是数字")
    if num != num or num in (float("inf"), float("-inf")):
        raise ValueError(f"{label}必须是有限数字")
    return _plain_number(num)

NODE_LABELS = {
    "trigger": "触发器",
    "http": "HTTP 请求",
    "script": "运行脚本",
    "condition": "条件判断",
    "switch": "多分支",
    "loop_start": "循环开始",
    "loop_end": "循环结束",
    "set_var": "设置变量",
    "template": "拼接文本",
    "send_message": "发送消息",
    "delay": "延时",
}

OPS = {
    "eq": "等于",
    "neq": "不等于",
    "contains": "包含",
    "not_contains": "不包含",
    "gt": "大于",
    "gte": "大于等于",
    "lt": "小于",
    "lte": "小于等于",
    "in": "在列表中",
    "not_in": "不在列表中",
    "is_empty": "为空",
    "is_not_empty": "不为空",
    "exists": "存在",
    "not_exists": "不存在",
    "truthy": "为真",
    "falsy": "为假",
}

HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
VALUE_TYPES = ["auto", "string", "number", "boolean", "json"]
LOOP_RESERVED = {"trigger", "inputs", "vars", "nodes", "secrets", "loop", "now"}
VAR_RESERVED = {"trigger", "inputs", "vars", "nodes", "secrets", "loop", "now", "item", "index"}


class WorkflowValidationError(ValueError):
    def __init__(self, errors: list[str]):
        super().__init__("；".join(errors))
        self.errors = errors


class NodeFailure(Exception):
    def __init__(self, message: str, *, output: Any = None, log_input: Any = None):
        super().__init__(message)
        self.message = message
        self.output = output
        self.log_input = log_input


class NodeExecutionError(Exception):
    def __init__(self, message: str, *, output: Any = None, log_input: Any = None):
        super().__init__(message)
        self.message = message
        self.output = output
        self.log_input = log_input


# ---------------------------------------------------------------------------
# Cron helpers
# ---------------------------------------------------------------------------
def _zone(tz_name: str):
    try:
        return ZoneInfo(tz_name or config.DEFAULT_TIMEZONE)
    except ZoneInfoNotFoundError as exc:
        raise ValueError(f"无效的时区：{tz_name}") from exc


def validate_cron(cron: str, tz_name: str) -> str | None:
    cron = (cron or "").strip()
    parts = cron.split()
    if len(parts) != 5:
        return "Cron 表达式需要 5 个字段（分 时 日 月 周），例如：0 9 * * 1-5"
    try:
        ZoneInfo(tz_name or config.DEFAULT_TIMEZONE)
    except ZoneInfoNotFoundError:
        return f"无效的时区：{tz_name}"
    if not croniter.is_valid(cron):
        return f"Cron 表达式不合法：{cron}"
    return None


def compute_next_run(cron: str, tz_name: str, base: datetime | None = None) -> str:
    tz = _zone(tz_name)
    base_local = (base or utcnow()).astimezone(tz)
    nxt = croniter(cron, base_local).get_next(datetime)
    return to_iso(nxt)


def preview_cron(cron: str, tz_name: str, count: int = 5) -> list[dict]:
    err = validate_cron(cron, tz_name)
    if err:
        raise ValueError(err)
    tz = _zone(tz_name)
    it = croniter(cron, utcnow().astimezone(tz))
    out = []
    for _ in range(max(1, min(count, 10))):
        nxt = it.get_next(datetime)
        out.append({"utc": to_iso(nxt), "local": nxt.strftime("%Y-%m-%d %H:%M %Z")})
    return out


# ---------------------------------------------------------------------------
# Definition helpers and validation
# ---------------------------------------------------------------------------
def default_workflow_definition() -> dict:
    return {
        "version": 1,
        "nodes": [
            {
                "id": "node_trigger",
                "key": "trigger_1",
                "type": "trigger",
                "name": "触发器",
                "x": 80,
                "y": 220,
                "config": {
                    "schedule_enabled": False,
                    "cron": "0 9 * * *",
                    "timezone": config.DEFAULT_TIMEZONE,
                    "inputs": [],
                },
            }
        ],
        "edges": [],
    }


def output_handles(node: dict) -> list[tuple[str, str]]:
    ntype = node.get("type")
    if ntype == "trigger":
        return [("out", "")]
    if ntype in ("http", "script", "set_var", "template", "send_message", "delay"):
        return [("out", "")]
    if ntype == "condition":
        return [("true", "是"), ("false", "否")]
    if ntype == "switch":
        cases = (node.get("config") or {}).get("cases")
        cases = cases if isinstance(cases, list) else []
        handles = [(f"case_{i}", str((c or {}).get("name") or f"分支{i + 1}") if isinstance(c, dict) else f"分支{i + 1}") for i, c in enumerate(cases)]
        handles.append(("else", "否则"))
        return handles
    if ntype == "loop_start":
        return [("body", "循环体"), ("done", "完成")]
    return []


def get_trigger_node(definition: dict) -> dict | None:
    for node in definition.get("nodes") or []:
        if isinstance(node, dict) and node.get("type") == "trigger":
            return node
    return None


def normalize_definition(definition: Any) -> dict:
    if not isinstance(definition, dict):
        return {"nodes": [], "edges": []}
    nodes = definition.get("nodes") if isinstance(definition.get("nodes"), list) else []
    edges = definition.get("edges") if isinstance(definition.get("edges"), list) else []
    norm_edges = []
    for edge in edges:
        if not isinstance(edge, dict):
            continue
        norm_edges.append(
            {
                "id": str(edge.get("id") or uuid.uuid4().hex[:10]),
                "source": edge.get("source"),
                "sourceHandle": edge.get("sourceHandle") or "out",
                "target": edge.get("target"),
                "targetHandle": edge.get("targetHandle") or "in",
            }
        )
    return {"version": definition.get("version", 1), "nodes": nodes, "edges": norm_edges}


def _validate_kv_list(value: Any, label: str, errors: list[str]) -> None:
    if value is None:
        return
    if not isinstance(value, list):
        errors.append(f"{label}必须是列表")
        return
    for i, pair in enumerate(value, start=1):
        if not isinstance(pair, dict):
            errors.append(f"{label}第 {i} 行格式不正确")
            continue
        k = pair.get("key")
        v = pair.get("value")
        if k is not None and not isinstance(k, (str, int, float)):
            errors.append(f"{label}第 {i} 行名称必须是字符串")
        if v is not None and not isinstance(v, (str, int, float, bool)):
            errors.append(f"{label}第 {i} 行值必须是字符串")


def _validate_rules(rules: Any, label: str, errors: list[str]) -> None:
    if not isinstance(rules, list) or not rules:
        errors.append(f"{label}至少需要一条规则")
        return
    for i, rule in enumerate(rules, start=1):
        if not isinstance(rule, dict):
            errors.append(f"{label}第 {i} 条规则格式不正确")
            continue
        left = rule.get("left")
        if left is None or (isinstance(left, str) and not left.strip()):
            errors.append(f"{label}第 {i} 条规则缺少左值")
        op = rule.get("op")
        if op not in OPS:
            errors.append(f"{label}第 {i} 条规则的操作符不支持：{op}")
        if "right" in rule and rule.get("right") is not None and not isinstance(rule.get("right"), (str, int, float, bool)):
            errors.append(f"{label}第 {i} 条规则的右值必须是字符串")


def _validate_node_config(node: dict, errors: list[str]) -> None:
    ntype = node.get("type")
    name = node.get("name") or node.get("id") or "未命名节点"
    prefix = f"节点「{name}」："
    cfg = node.get("config") if isinstance(node.get("config"), dict) else {}
    local: list[str] = []

    if ntype == "trigger":
        inputs = cfg.get("inputs")
        if inputs is not None and not isinstance(inputs, list):
            local.append("输入变量必须是列表")
            inputs = []
        seen_inputs: set[str] = set()
        for i, item in enumerate(inputs or [], start=1):
            if not isinstance(item, dict):
                local.append(f"第 {i} 个输入变量格式不正确")
                continue
            key = str(item.get("key") or "").strip()
            if not NAME_RE.match(key):
                local.append(f"输入变量名「{key}」不合法（字母/数字/下划线，不能以数字开头）")
            elif key in seen_inputs:
                local.append(f"输入变量名「{key}」重复")
            seen_inputs.add(key)
            if cfg.get("schedule_enabled") and item.get("required") and not str(item.get("default") or "").strip():
                local.append(f"已启用定时触发，必填输入「{item.get('label') or key}」必须填写默认值（定时触发使用默认值）")
        if cfg.get("schedule_enabled"):
            cron_err = validate_cron(str(cfg.get("cron") or ""), str(cfg.get("timezone") or config.DEFAULT_TIMEZONE))
            if cron_err:
                local.append(cron_err)

    elif ntype == "http":
        if not str(cfg.get("url") or "").strip():
            local.append("URL 不能为空")
        if str(cfg.get("method") or "GET").upper() not in HTTP_METHODS:
            local.append("HTTP 方法不支持")
        _validate_kv_list(cfg.get("headers"), "请求头", local)
        _validate_kv_list(cfg.get("query"), "查询参数", local)
        if cfg.get("body_type", "none") not in ("none", "json", "raw"):
            local.append("请求体类型不支持")
        auth_type = cfg.get("auth_type", "none")
        if auth_type not in ("none", "bearer", "basic"):
            local.append("认证方式不支持")
        elif auth_type == "bearer" and not str(cfg.get("auth_token") or "").strip():
            local.append("Bearer Token 不能为空")
        elif auth_type == "basic" and not str(cfg.get("auth_user") or "").strip():
            local.append("Basic 认证用户名不能为空")
        try:
            timeout = float(cfg.get("timeout", 20))
            if not (1 <= timeout <= 180):
                local.append("超时时间必须在 1 到 180 秒之间")
        except (TypeError, ValueError):
            local.append("超时时间必须是数字")

    elif ntype == "script":
        if not str(cfg.get("script_id") or "").strip():
            local.append("请选择要运行的脚本")
        _validate_kv_list(cfg.get("args"), "脚本参数", local)
        try:
            timeout = int(cfg.get("timeout", 30))
            if not (1 <= timeout <= 300):
                local.append("脚本超时必须在 1 到 300 秒之间")
        except (TypeError, ValueError):
            local.append("脚本超时必须是整数")

    elif ntype == "condition":
        _validate_rules(cfg.get("rules"), "条件规则", local)
        if cfg.get("logic", "and") not in ("and", "or"):
            local.append("条件组合方式只支持 and / or")

    elif ntype == "switch":
        cases = cfg.get("cases")
        if not isinstance(cases, list) or not cases:
            local.append("多分支至少需要 1 个分支")
        elif len(cases) > 8:
            local.append("多分支最多支持 8 个分支")
        else:
            for i, case in enumerate(cases, start=1):
                if not isinstance(case, dict):
                    local.append(f"第 {i} 个分支格式不正确")
                    continue
                _validate_rules(case.get("rules"), f"分支「{case.get('name') or i}」", local)
                if case.get("logic", "and") not in ("and", "or"):
                    local.append(f"分支「{case.get('name') or i}」的组合方式只支持 and / or")

    elif ntype == "loop_start":
        mode = cfg.get("mode", "foreach")
        if mode not in ("foreach", "count"):
            local.append("循环模式不支持")
        try:
            max_iter = int(cfg.get("max_iterations", 200))
            if not (1 <= max_iter <= MAX_LOOP_ITERATIONS):
                local.append(f"最大循环次数必须在 1 到 {MAX_LOOP_ITERATIONS} 之间")
        except (TypeError, ValueError):
            local.append("最大循环次数必须是整数")
            max_iter = 200
        if mode == "foreach" and not str(cfg.get("items") or "").strip():
            local.append("ForEach 模式必须填写要遍历的数组表达式")
        if mode == "count":
            raw_count = cfg.get("count", 1)
            if not (isinstance(raw_count, str) and "{{" in raw_count):
                try:
                    count = float(raw_count)
                    if not count.is_integer():
                        raise ValueError
                    count = int(count)
                    if not (1 <= count <= max_iter):
                        local.append(f"循环次数必须在 1 到最大循环次数（{max_iter}）之间")
                except (TypeError, ValueError):
                    local.append("循环次数必须是整数")
            for field_name, label, default in (("start", "循环起始值", 0), ("step", "循环步长", 1)):
                raw_val = cfg.get(field_name, default)
                if raw_val is None or raw_val == "":
                    continue
                if isinstance(raw_val, str) and "{{" in raw_val:
                    continue
                try:
                    num = float(raw_val)
                    if num != num or num in (float("inf"), float("-inf")):
                        raise ValueError
                except (TypeError, ValueError):
                    local.append(f"{label}必须是数字")
        item_var = str(cfg.get("item_var") or "item").strip()
        index_var = str(cfg.get("index_var") or "index").strip()
        for var_name in (item_var, index_var):
            if not NAME_RE.match(var_name):
                local.append(f"循环变量名「{var_name}」不合法")
            elif var_name in LOOP_RESERVED:
                local.append(f"循环变量名「{var_name}」是保留名，请更换")
        if item_var == index_var:
            local.append("元素变量名和序号变量名不能相同")

    elif ntype == "loop_end":
        if cfg.get("collect") is not None and not isinstance(cfg.get("collect"), (str, int, float, bool)):
            local.append("收集表达式必须是字符串")

    elif ntype == "set_var":
        var_name = str(cfg.get("name") or "").strip()
        if not NAME_RE.match(var_name):
            local.append("变量名不合法（字母/数字/下划线，不能以数字开头）")
        elif var_name in VAR_RESERVED:
            local.append(f"变量名「{var_name}」是系统保留名，请更换")
        if cfg.get("value_type", "auto") not in VALUE_TYPES:
            local.append("变量值类型不支持")

    elif ntype == "template":
        if not str(cfg.get("template") or "").strip():
            local.append("拼接模板不能为空")

    elif ntype == "send_message":
        source = str(cfg.get("source") or "pack")
        robot_ids = cfg.get("robot_ids")
        if not isinstance(robot_ids, list) or not robot_ids:
            local.append("至少选择一个目标群机器人")
        if source == "inline":
            itype = str(cfg.get("inline_type") or "")
            if itype not in wecom.TYPES:
                local.append("请选择内联消息类型（文本 / Markdown / 图片 / 图文 / 文件 / 语音 / 模板卡片）")
            if cfg.get("inline_config") is not None and not isinstance(cfg.get("inline_config"), dict):
                local.append("内联消息内容格式不正确")
        elif source == "pack":
            if not str(cfg.get("pack_id") or "").strip():
                local.append("请选择要发送的消息包（或把消息来源改为直接编辑单条消息）")
            for key in ("var_values", "static_values"):
                if cfg.get(key) is not None and not isinstance(cfg.get(key), dict):
                    local.append(f"{key} 必须是对象")
        else:
            local.append("不支持的消息来源，只支持 pack / inline")

    elif ntype == "delay":
        try:
            seconds = float(cfg.get("seconds", 1))
            if not (0 <= seconds <= MAX_DELAY_SECONDS):
                local.append(f"延时秒数必须在 0 到 {MAX_DELAY_SECONDS} 之间")
        except (TypeError, ValueError):
            local.append("延时秒数必须是数字")

    errors.extend(prefix + e for e in local)


def validate_workflow(definition: Any) -> tuple[dict, list[str]]:
    """Validate a workflow definition. Returns (normalised_definition, errors)."""
    if not isinstance(definition, dict):
        return {"version": 1, "nodes": [], "edges": []}, ["流程定义格式不正确"]
    definition = normalize_definition(definition)
    errors: list[str] = []
    raw_nodes = definition["nodes"]
    raw_edges = definition["edges"]
    if not isinstance(raw_nodes, list) or not raw_nodes:
        return definition, ["流程里没有任何节点"]
    if len(raw_nodes) > 120:
        errors.append("节点数量不能超过 120 个")

    nodes: dict[str, dict] = {}
    keys: dict[str, str] = {}
    triggers: list[str] = []
    for idx, node in enumerate(raw_nodes, start=1):
        if not isinstance(node, dict):
            errors.append(f"第 {idx} 个节点格式不正确")
            continue
        nid = str(node.get("id") or "").strip()
        if not nid:
            errors.append(f"第 {idx} 个节点缺少 id")
            continue
        if nid in nodes:
            errors.append(f"节点 id 重复：{nid}")
            continue
        ntype = node.get("type")
        if ntype not in NODE_LABELS:
            errors.append(f"节点「{node.get('name') or nid}」类型不支持：{ntype}")
            continue
        node = {"id": nid, "key": str(node.get("key") or "").strip(), "type": ntype,
                "name": str(node.get("name") or NODE_LABELS[ntype]).strip() or NODE_LABELS[ntype],
                "x": node.get("x", 0), "y": node.get("y", 0),
                "config": node.get("config") if isinstance(node.get("config"), dict) else {}}
        nodes[nid] = node
        key = node["key"]
        if not NAME_RE.match(key):
            errors.append(f"节点「{node['name']}」的变量别名「{key}」不合法（字母/数字/下划线，不能以数字开头）")
        elif key in keys:
            errors.append(f"节点别名「{key}」重复（节点「{keys[key]}」与「{node['name']}」）")
        else:
            keys[key] = node["name"]
        if ntype == "trigger":
            triggers.append(nid)
        _validate_node_config(node, errors)

    if len(triggers) != 1:
        errors.append(f"流程必须有且仅有 1 个触发器节点（当前 {len(triggers)} 个）")
    if not nodes:
        return definition, errors or ["流程里没有可用节点"]

    outgoing: dict[tuple[str, str], str] = {}
    adjacency: dict[str, list[str]] = {nid: [] for nid in nodes}
    incoming_count: dict[str, int] = {nid: 0 for nid in nodes}
    edge_ids: set[str] = set()
    normalized_edges: list[dict] = []
    for idx, edge in enumerate(raw_edges, start=1):
        if not isinstance(edge, dict):
            errors.append(f"第 {idx} 条连线格式不正确")
            continue
        src = edge.get("source")
        tgt = edge.get("target")
        handle = edge.get("sourceHandle") or "out"
        target_handle = edge.get("targetHandle") or "in"
        eid = str(edge.get("id") or f"e_{uuid.uuid4().hex[:10]}")
        if eid in edge_ids:
            eid = f"e_{uuid.uuid4().hex[:10]}"
        edge_ids.add(eid)
        if src not in nodes:
            errors.append(f"连线 {idx} 的起点节点不存在")
            continue
        if tgt not in nodes:
            errors.append(f"连线 {idx} 的终点节点不存在")
            continue
        src_node = nodes[src]
        tgt_node = nodes[tgt]
        valid_handles = [h for h, _ in output_handles(src_node)]
        if not valid_handles:
            errors.append(f"连线 {idx}：节点「{src_node['name']}」没有可用的出口")
            continue
        if handle not in valid_handles:
            errors.append(f"连线 {idx}：节点「{src_node['name']}」不存在出口「{handle}」")
            continue
        if tgt_node["type"] == "trigger":
            errors.append(f"连线 {idx}：触发器不能作为连线终点")
            continue
        if target_handle != "in":
            errors.append(f"连线 {idx}：不支持的入口「{target_handle}」")
            continue
        if src == tgt:
            errors.append(f"连线 {idx}：节点「{src_node['name']}」不能连接到自身")
            continue
        if (src, handle) in outgoing:
            errors.append(f"节点「{src_node['name']}」的出口「{handle}」只能连接一条线，请删除重复连线")
            continue
        outgoing[(src, handle)] = tgt
        adjacency[src].append(tgt)
        incoming_count[tgt] += 1
        normalized_edges.append({"id": eid, "source": src, "sourceHandle": handle, "target": tgt, "targetHandle": "in"})

    # DAG check via Kahn
    indeg = dict(incoming_count)
    queue = [nid for nid in nodes if indeg[nid] == 0]
    visited = 0
    while queue:
        cur = queue.pop()
        visited += 1
        for nxt in adjacency[cur]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                queue.append(nxt)
    if visited != len(nodes):
        errors.append("流程中存在环形连线，请删除形成环路的连线（循环请使用“循环开始 / 循环结束”节点）")

    # Reachability from trigger
    if len(triggers) == 1:
        reachable: set[str] = set()
        stack = [triggers[0]]
        while stack:
            cur = stack.pop()
            if cur in reachable:
                continue
            reachable.add(cur)
            stack.extend(adjacency.get(cur, []))
        for nid, node in nodes.items():
            if nid not in reachable:
                errors.append(f"节点「{node['name']}」不可达，请把它连到流程里或删除")

    normalized = {
        "version": 1,
        "nodes": list(nodes.values()),
        "edges": normalized_edges,
    }
    return normalized, errors


# ---------------------------------------------------------------------------
# Engine
# ---------------------------------------------------------------------------
def _sanitize_headers(headers: dict) -> dict:
    hidden = {"authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key", "api-key"}
    return {k: ("••••••" if k.lower() in hidden else v) for k, v in headers.items()}


def _num(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def _loose_eq(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        if isinstance(a, str) and a.strip().lower() in ("true", "false") and isinstance(b, bool):
            return (a.strip().lower() == "true") == b
        if isinstance(b, str) and b.strip().lower() in ("true", "false") and isinstance(a, bool):
            return (b.strip().lower() == "true") == a
        return a is b or a == b
    na, nb = _num(a), _num(b)
    if na is not None and nb is not None:
        return na == nb
    return a == b


def evaluate_op(left: Any, op: str, right: Any) -> bool:
    if op == "eq":
        return _loose_eq(left, right)
    if op == "neq":
        return not _loose_eq(left, right)
    if op in ("contains", "not_contains"):
        if isinstance(left, (list, tuple, set)):
            res = any(_loose_eq(item, right) for item in left)
        elif isinstance(left, dict):
            res = to_text(right) in left
        elif left is None:
            res = False
        else:
            res = to_text(right) in to_text(left)
        return (not res) if op == "not_contains" else res
    if op in ("gt", "gte", "lt", "lte"):
        na, nb = _num(left), _num(right)
        if na is None or nb is None:
            if isinstance(left, str) and isinstance(right, str):
                a, b = left, right
            else:
                return False
        else:
            a, b = na, nb
        if op == "gt":
            return a > b
        if op == "gte":
            return a >= b
        if op == "lt":
            return a < b
        return a <= b
    if op in ("in", "not_in"):
        if isinstance(right, (list, tuple, set)):
            res = any(_loose_eq(item, left) for item in right)
        elif isinstance(right, dict):
            res = to_text(left) in right
        elif right is None:
            res = False
        else:
            res = to_text(left) in to_text(right)
        return (not res) if op == "not_in" else res
    if op == "is_empty":
        return left is None or left == "" or left == [] or left == {}
    if op == "is_not_empty":
        return not (left is None or left == "" or left == [] or left == {})
    if op == "exists":
        return left is not None
    if op == "not_exists":
        return left is None
    if op == "truthy":
        return bool(left)
    if op == "falsy":
        return not bool(left)
    raise ValueError(f"未知操作符：{op}")


class WorkflowEngine:
    def __init__(self, workflow_row: dict, inputs: dict, run_id: str):
        self.run_id = run_id
        self.workflow_row = workflow_row
        self.workflow_id = workflow_row["id"]
        self.workflow_name = workflow_row["name"]
        self.inputs = inputs or {}
        self.definition = normalize_definition(json.loads(workflow_row["definition_json"]))
        self.nodes: dict[str, dict] = {n["id"]: n for n in self.definition["nodes"] if isinstance(n, dict) and n.get("id")}
        self.edges: dict[tuple[str, str], str] = {}
        for edge in self.definition["edges"]:
            self.edges[(edge["source"], edge["sourceHandle"])] = edge["target"]
        self.trigger = get_trigger_node(self.definition)
        self.ctx: dict[str, Any] = {
            "trigger": self.inputs,
            "inputs": self.inputs,
            "vars": {},
            "nodes": {},
            "secrets": self._load_secrets(),
            "now": utcnow_iso(),
        }
        self.secret_values: list[str] = [v for v in self.ctx["secrets"].values() if isinstance(v, str)]
        self.events: list[dict] = []
        self.loop_stack: list[dict] = []
        self._loop_ctx_keys: set[str] = set()
        self.steps = 0
        self._started_monotonic = time.monotonic()

    def _load_secrets(self) -> dict[str, str]:
        out: dict[str, str] = {}
        with db() as conn:
            rows = conn.execute("SELECT name, value_enc FROM secrets").fetchall()
        for row in rows:
            try:
                out[row["name"]] = decrypt_text(row["value_enc"])
            except Exception:
                continue
        return out

    # -- logging -----------------------------------------------------------
    def _persist_log(self) -> None:
        with db() as conn:
            conn.execute("UPDATE flow_runs SET log_json = ? WHERE id = ?", (json.dumps(self.events, ensure_ascii=False, default=str), self.run_id))

    def _event_start(self, node: dict) -> dict:
        ev = {
            "node_id": node["id"],
            "node_key": node.get("key", ""),
            "node_name": node.get("name", ""),
            "node_type": node.get("type", ""),
            "status": "running",
            "started_at": utcnow_iso(),
            "duration_ms": None,
            "input": None,
            "output": None,
            "error": None,
        }
        self.events.append(ev)
        self._persist_log()
        return ev

    def _safe(self, value: Any) -> Any:
        return truncate_for_log(redact(value, self.secret_values))

    def _event_finish(self, ev: dict, status: str, *, output: Any = None, error: str | None = None,
                      log_input: Any = None, duration_ms: int | None = None) -> None:
        ev["status"] = status
        if duration_ms is not None:
            ev["duration_ms"] = duration_ms
        if error is not None:
            ev["error"] = redact(error, self.secret_values)
        if log_input is not None:
            ev["input"] = self._safe(log_input)
        if output is not None:
            ev["output"] = self._safe(output)
        ev["finished_at"] = utcnow_iso()
        self._persist_log()

    def finalize_open_events(self, error: str) -> None:
        """If a run aborts inside a loop, the loop_start event is still marked running; close it."""
        now = utcnow_iso()
        changed = False
        for ev in self.events:
            if ev.get("status") == "running":
                ev["status"] = "failed"
                ev["error"] = redact(error, self.secret_values)
                ev["finished_at"] = now
                changed = True
        if changed:
            self._persist_log()

    def _next(self, node_id: str, handle: str) -> str | None:
        return self.edges.get((node_id, handle))

    # -- loops -------------------------------------------------------------
    def _set_loop_context(self) -> None:
        # Rebuild variables for every active loop, outermost first, so nested loops keep outer variables.
        for key in self._loop_ctx_keys:
            self.ctx.pop(key, None)
        self._loop_ctx_keys = set()
        top_value: Any = None
        top_index: Any = None
        for frame in self.loop_stack:
            item = frame["items"][frame["index"]]
            # Count mode: both item and index expose the counter (start + round * step);
            # with the defaults (start 0, step 1) that is 0..N-1, same as before.
            idx_value = item if frame.get("mode") == "count" else frame["index"]
            self.ctx[frame["item_var"]] = item
            self.ctx[frame["index_var"]] = idx_value
            self._loop_ctx_keys.add(frame["item_var"])
            self._loop_ctx_keys.add(frame["index_var"])
            top_value, top_index = item, idx_value
        if self.loop_stack:
            self.ctx["loop"] = {"item": top_value, "index": top_index}
        else:
            self.ctx.pop("loop", None)

    def _begin_loop(self, node: dict) -> dict:
        cfg = node.get("config") or {}
        mode = cfg.get("mode", "foreach")
        max_iter = int(cfg.get("max_iterations", 200))
        if mode == "count":
            raw_count = render_value(cfg.get("count", 1), self.ctx, "number")
            try:
                count = int(raw_count)
            except (TypeError, ValueError):
                raise ValueError("循环次数必须是整数")
            if count < 1 or count > max_iter:
                raise ValueError(f"循环次数必须在 1 到最大循环次数（{max_iter}）之间")
            start_raw = cfg.get("start", 0)
            step_raw = cfg.get("step", 1)
            if isinstance(start_raw, str) and "{{" in start_raw:
                start_raw = render_value(start_raw, self.ctx, "number")
            if isinstance(step_raw, str) and "{{" in step_raw:
                step_raw = render_value(step_raw, self.ctx, "number")
            start_num = _loop_number(start_raw, 0, "循环起始值")
            step_num = _loop_number(step_raw, 1, "循环步长")
            items = [_plain_number(start_num + i * step_num) for i in range(count)]
        else:
            start_num = 0
            step_num = 1
            raw = render_value(cfg.get("items", ""), self.ctx, "auto")
            if isinstance(raw, str):
                stripped = raw.strip()
                try:
                    raw = json.loads(stripped)
                except Exception:
                    raise ValueError("ForEach 的数据必须是数组（可引用上游输出的数组字段，如 {{ nodes.http_1.output.body.list }}）")
            if not isinstance(raw, list):
                raise ValueError("ForEach 的数据必须是数组")
            items = raw
            if len(items) > max_iter:
                raise ValueError(f"数组长度 {len(items)} 超过最大循环次数 {max_iter}")
        frame = {
            "loop_id": node["id"],
            "loop_key": node["key"],
            "loop_name": node["name"],
            "items": items,
            "index": 0,
            "results": [],
            "item_var": str(cfg.get("item_var") or "item"),
            "index_var": str(cfg.get("index_var") or "index"),
            "collect": cfg.get("collect"),
            "mode": mode,
            "start": start_num,
            "step": step_num,
        }
        self.loop_stack.append(frame)
        self._set_loop_context()
        return frame

    # -- node execution ----------------------------------------------------
    async def _exec_node(self, node: dict) -> tuple[str, Any, Any]:
        ntype = node["type"]
        cfg = node.get("config") or {}
        if ntype == "http":
            return await self._exec_http(node, cfg)
        if ntype == "script":
            return await self._exec_script(node, cfg)
        if ntype == "condition":
            return self._exec_condition(node, cfg)
        if ntype == "switch":
            return self._exec_switch(node, cfg)
        if ntype == "set_var":
            return self._exec_set_var(node, cfg)
        if ntype == "template":
            return self._exec_template(node, cfg)
        if ntype == "send_message":
            return await self._exec_send(node, cfg)
        if ntype == "delay":
            return await self._exec_delay(node, cfg)
        raise ValueError(f"节点类型「{ntype}」不支持在此处执行")

    async def _exec_http(self, node: dict, cfg: dict) -> tuple[str, Any, Any]:
        method = str(cfg.get("method") or "GET").upper()
        url = render_text(cfg.get("url", ""), self.ctx).strip()
        if not url.startswith(("http://", "https://")):
            raise ValueError("URL 必须以 http:// 或 https:// 开头")
        headers: dict[str, str] = {}
        for pair in cfg.get("headers") or []:
            if not isinstance(pair, dict):
                continue
            k = render_text(pair.get("key", ""), self.ctx).strip()
            if k:
                headers[k] = render_text(pair.get("value", ""), self.ctx)
        params: dict[str, str] = {}
        for pair in cfg.get("query") or []:
            if not isinstance(pair, dict):
                continue
            k = render_text(pair.get("key", ""), self.ctx).strip()
            if k:
                params[k] = render_text(pair.get("value", ""), self.ctx)
        auth = None
        auth_type = cfg.get("auth_type", "none")
        if auth_type == "bearer":
            token = render_text(cfg.get("auth_token", ""), self.ctx).strip()
            if not token:
                raise ValueError("Bearer Token 为空")
            headers["Authorization"] = f"Bearer {token}"
        elif auth_type == "basic":
            auth = httpx.BasicAuth(
                render_text(cfg.get("auth_user", ""), self.ctx),
                render_text(cfg.get("auth_pass", ""), self.ctx),
            )
        body_type = cfg.get("body_type", "none")
        kwargs: dict[str, Any] = {}
        log_body: Any = None
        if body_type == "json":
            rendered = render_text(cfg.get("body", ""), self.ctx)
            if not rendered.strip():
                raise ValueError("JSON 请求体为空")
            try:
                parsed = json.loads(rendered)
            except Exception as exc:
                raise ValueError(f"JSON 请求体解析失败（模板渲染后）：{exc}") from exc
            kwargs["json"] = parsed
            log_body = parsed
        elif body_type == "raw":
            rendered = render_text(cfg.get("body", ""), self.ctx)
            kwargs["content"] = rendered.encode("utf-8")
            log_body = rendered

        try:
            timeout = float(cfg.get("timeout", 20))
        except (TypeError, ValueError):
            timeout = 20.0
        log_input = {
            "method": method,
            "url": url,
            "headers": _sanitize_headers({k: v for k, v in headers.items() if k.lower() != "authorization"}),
            "query": params,
            "body": log_body,
            "timeout_sec": timeout,
        }
        if "Authorization" in headers:
            log_input["auth"] = "Bearer ••••••" if auth_type == "bearer" else "Basic ••••••"
        if params:
            kwargs["params"] = params
        started = time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=min(10.0, timeout)), follow_redirects=True) as client:
                resp = await client.request(method, url, headers=headers, auth=auth, **kwargs)
        except httpx.TimeoutException as exc:
            raise NodeFailure(f"HTTP 请求超时（{timeout:g} 秒）", log_input=log_input) from exc
        except httpx.HTTPError as exc:
            raise NodeFailure(f"HTTP 请求失败：{exc}", log_input=log_input) from exc
        elapsed = int((time.monotonic() - started) * 1000)
        parsed_body: Any = None
        try:
            if resp.content:
                ct = resp.headers.get("content-type", "").lower()
                text_body = resp.text
                if "json" in ct or text_body.lstrip().startswith(("{", "[")):
                    try:
                        parsed_body = resp.json()
                    except Exception:
                        parsed_body = text_body
                else:
                    parsed_body = text_body
            else:
                parsed_body = ""
        except Exception:
            parsed_body = ""
        output = {
            "status_code": resp.status_code,
            "ok": 200 <= resp.status_code < 400,
            "headers": _sanitize_headers({k: v for k, v in resp.headers.items() if k.lower() != "set-cookie"}),
            "body": parsed_body,
            "elapsed_ms": elapsed,
        }
        if cfg.get("fail_on_http_error", True) and resp.status_code >= 400:
            preview = to_text(parsed_body)
            if len(preview) > 300:
                preview = preview[:300] + "…"
            raise NodeFailure(f"HTTP {resp.status_code}：{preview}", output=output, log_input=log_input)
        return "out", output, log_input

    async def _exec_script(self, node: dict, cfg: dict) -> tuple[str, Any, Any]:
        script_id = str(cfg.get("script_id") or "").strip()
        row = get_script_row(script_id)
        log_input: dict[str, Any] = {"script_id": script_id}
        if not row:
            raise NodeFailure("脚本不存在或已删除，请重新选择脚本", log_input=log_input)
        args: dict[str, Any] = {}
        for pair in cfg.get("args") or []:
            if not isinstance(pair, dict):
                continue
            k = render_text(pair.get("key", ""), self.ctx).strip()
            if k:
                args[k] = render_value(pair.get("value", ""), self.ctx, "auto")
        try:
            timeout = int(cfg.get("timeout", 30))
        except (TypeError, ValueError):
            timeout = 30
        log_input.update({"filename": row["filename"], "runtime": row["runtime"], "args": args, "timeout": timeout})
        try:
            result = await run_script_file(row, args, timeout)
        except ScriptError as exc:
            raise NodeFailure(str(exc), log_input=log_input) from exc
        log_input["stdout"] = result.get("stdout", "")[:1500]
        if result.get("stderr"):
            log_input["stderr"] = result["stderr"]
        return "out", result["output"], log_input

    def _eval_rules(self, rules: list[dict], logic: str) -> tuple[bool, list[dict]]:
        logic = logic if logic in ("and", "or") else "and"
        trace: list[dict] = []
        values: list[bool] = []
        for idx, rule in enumerate(rules or [], start=1):
            if not isinstance(rule, dict):
                continue
            op = rule.get("op")
            if op not in OPS:
                raise ValueError(f"第 {idx} 条规则的操作符不支持：{op}")
            left = parse_operand(rule.get("left", ""), self.ctx)
            right = None if op in ("is_empty", "is_not_empty", "exists", "not_exists", "truthy", "falsy") else parse_operand(rule.get("right", ""), self.ctx)
            try:
                ok = evaluate_op(left, op, right)
            except Exception as exc:
                raise ValueError(f"第 {idx} 条规则判断失败：{exc}") from exc
            values.append(bool(ok))
            trace.append({"left": left, "op": op, "right": right, "result": bool(ok)})
        if not values:
            return False, trace
        result = all(values) if logic == "and" else any(values)
        return result, trace

    def _exec_condition(self, node: dict, cfg: dict) -> tuple[str, Any, Any]:
        logic = cfg.get("logic", "and")
        result, trace = self._eval_rules(cfg.get("rules") or [], logic)
        output = {"result": result, "logic": logic, "trace": trace}
        log_input = {"logic": logic, "rules": cfg.get("rules") or [], "trace": trace}
        return ("true" if result else "false"), output, log_input

    def _exec_switch(self, node: dict, cfg: dict) -> tuple[str, Any, Any]:
        cases = cfg.get("cases") if isinstance(cfg.get("cases"), list) else []
        handle = "else"
        matched_name = None
        matched_index = None
        traces: list[dict] = []
        for i, case in enumerate(cases):
            if not isinstance(case, dict):
                continue
            result, trace = self._eval_rules(case.get("rules") or [], case.get("logic", "and"))
            traces.append({"case": case.get("name") or f"分支{i + 1}", "matched": result, "trace": trace})
            if result and handle == "else":
                handle = f"case_{i}"
                matched_name = case.get("name") or f"分支{i + 1}"
                matched_index = i
        output = {"handle": handle, "matched_case": matched_index, "matched_name": matched_name, "trace": traces}
        log_input = {"cases": cases, "trace": traces}
        return handle, output, log_input

    def _exec_set_var(self, node: dict, cfg: dict) -> tuple[str, Any, Any]:
        name = str(cfg.get("name") or "").strip()
        if not NAME_RE.match(name):
            raise ValueError(f"变量名不合法：{name}")
        value_type = cfg.get("value_type", "auto")
        value = render_value(cfg.get("value", ""), self.ctx, value_type)
        self.ctx["vars"][name] = value
        output = {"name": name, "value": value}
        log_input = {"name": name, "value_type": value_type, "raw": cfg.get("value", "")}
        return "out", output, log_input

    def _exec_template(self, node: dict, cfg: dict) -> tuple[str, Any, Any]:
        template = cfg.get("template", "")
        text = render_text(template, self.ctx)
        return "out", {"text": text}, {"template": template}

    async def _exec_send(self, node: dict, cfg: dict) -> tuple[str, Any, Any]:
        robot_ids = cfg.get("robot_ids") if isinstance(cfg.get("robot_ids"), list) else []
        source = str(cfg.get("source") or "pack")

        if source == "inline":
            itype = str(cfg.get("inline_type") or "")
            iconfig = cfg.get("inline_config") if isinstance(cfg.get("inline_config"), dict) else {}
            log_input: dict[str, Any] = {"source": "inline", "inline_type": itype, "robot_ids": robot_ids, "template": iconfig}
            if itype not in wecom.TYPES:
                raise NodeFailure("内联消息类型无效，请在节点面板重新选择", log_input=log_input)
            item = {"id": str(node.get("id") or "inline"), "type": itype, "config": iconfig}
            try:
                result = await send_inline(
                    item, robot_ids, self.ctx, source="workflow", run_id=self.run_id, secret_values=self.secret_values
                )
            except PackError as exc:
                raise NodeFailure(str(exc), log_input=log_input) from exc
            if result["failed"] and cfg.get("fail_on_error", True):
                first_err = next((f"{r['robot_name']}：{r['error']}" for r in result["results"] if not r["ok"]), "")
                raise NodeFailure(f"消息发送失败 {result['failed']} 个群（{first_err}）", output=result, log_input=log_input)
            return "out", result, log_input

        pack_id = str(cfg.get("pack_id") or "").strip()
        pack_row = get_pack_row(pack_id)
        log_input = {"pack_id": pack_id, "robot_ids": robot_ids, "variables": {}}
        if not pack_row:
            raise NodeFailure("消息包不存在或已删除", log_input=log_input)
        pack = pack_public(pack_row)
        var_values = cfg.get("var_values") if isinstance(cfg.get("var_values"), dict) else {}
        static_values = cfg.get("static_values") if isinstance(cfg.get("static_values"), dict) else {}
        values: dict[str, Any] = {}
        for var in pack.get("variables") or []:
            name = var["name"]
            if name in static_values:
                values[name] = static_values[name]
            elif name in var_values:
                values[name] = render_value(var_values[name], self.ctx, "auto")
        log_input["pack_name"] = pack["name"]
        log_input["variables"] = values
        try:
            result = await send_pack(
                pack_row, robot_ids, values, source="workflow", run_id=self.run_id, secret_values=self.secret_values
            )
        except PackError as exc:
            raise NodeFailure(str(exc), log_input=log_input) from exc
        if result["failed"] and cfg.get("fail_on_error", True):
            first_err = ""
            for r in result["results"]:
                for it in r["items"]:
                    if it["status"] != "success":
                        first_err = f"{r['robot_name']}：{it['error']}"
                        break
                if first_err:
                    break
            raise NodeFailure(f"消息发送失败 {result['failed']} 条（{first_err}）", output=result, log_input=log_input)
        return "out", result, log_input

    async def _exec_delay(self, node: dict, cfg: dict) -> tuple[str, Any, Any]:
        seconds = float(render_value(cfg.get("seconds", 1), self.ctx, "number"))
        if not (0 <= seconds <= MAX_DELAY_SECONDS):
            raise ValueError(f"延时秒数必须在 0 到 {MAX_DELAY_SECONDS} 之间")
        await asyncio.sleep(seconds)
        return "out", {"slept_seconds": seconds}, {"seconds": seconds}

    # -- run orchestration -------------------------------------------------
    async def run(self) -> dict:
        if not self.trigger:
            raise NodeExecutionError("流程缺少触发器节点")
        # trigger pseudo event
        trig_ev = self._event_start(self.trigger)
        started_mono = time.monotonic()
        self._event_finish(trig_ev, "success", log_input={"inputs": self.inputs}, output={"inputs": self.inputs},
                           duration_ms=int((time.monotonic() - started_mono) * 1000))
        current = self._next(self.trigger["id"], "out")

        while current is not None:
            self.steps += 1
            if self.steps > MAX_STEPS:
                raise NodeExecutionError(f"执行步数超过上限 {MAX_STEPS}，可能存在无法结束的流程")
            node = self.nodes.get(current)
            if not node:
                raise NodeExecutionError("连线指向了不存在的节点")
            ntype = node["type"]
            ev = self._event_start(node)
            node_started = time.monotonic()
            try:
                if ntype == "loop_end":
                    collect_raw = (node.get("config") or {}).get("collect")
                    if not self.loop_stack:
                        raise ValueError("循环结束节点不在循环体内，请把它放在循环体流程的末尾")
                    frame = self.loop_stack[-1]
                    value = (
                        render_value(collect_raw, self.ctx, "auto")
                        if collect_raw is not None and to_text(collect_raw).strip() != ""
                        else None
                    )
                    finished_index = frame["index"]
                    if value is not None:
                        frame["results"].append(value)
                    frame["index"] += 1
                    log_input = {"collect": collect_raw, "value": value, "iteration": finished_index}
                    if frame["index"] < len(frame["items"]):
                        self._set_loop_context()
                        self._event_finish(
                            ev, "success", log_input=log_input,
                            output={"iteration": finished_index, "collected": value, "loop_finished": False},
                            duration_ms=int((time.monotonic() - node_started) * 1000),
                        )
                        current = self._next(frame["loop_id"], "body")
                    else:
                        self.loop_stack.pop()
                        self._set_loop_context()
                        final = {"results": frame["results"], "count": len(frame["results"]), "iterations": len(frame["items"])}
                        self.ctx["nodes"][frame["loop_key"]] = {"output": final}
                        start_ev = frame.get("start_event")
                        if start_ev is not None:
                            start_ev["status"] = "success"
                            start_ev["duration_ms"] = int((time.monotonic() - frame["start_mono"]) * 1000)
                            start_ev["finished_at"] = utcnow_iso()
                            start_ev["output"] = self._safe(
                                {"iterations": len(frame["items"]), "mode": frame["mode"], "results": frame["results"]}
                            )
                        self._event_finish(
                            ev, "success", log_input=log_input,
                            output={"iteration": finished_index, "collected": value, "loop_finished": True, "results": frame["results"]},
                            duration_ms=int((time.monotonic() - node_started) * 1000),
                        )
                        current = self._next(frame["loop_id"], "done")
                    continue

                if ntype == "loop_start":
                    cfg = node.get("config") or {}
                    frame = self._begin_loop(node)
                    frame["start_event"] = ev
                    frame["start_mono"] = node_started
                    log_input = {
                        "mode": frame["mode"],
                        "max_iterations": cfg.get("max_iterations", 200),
                        "items_expr": cfg.get("items"),
                        "count": cfg.get("count"),
                        "start": frame.get("start", 0),
                        "step": frame.get("step", 1),
                        "iterations": len(frame["items"]),
                        "values_preview": frame["items"][:10] if frame["mode"] == "count" else None,
                    }
                    if not frame["items"]:
                        self.loop_stack.pop()
                        self._set_loop_context()
                        final = {"results": [], "count": 0, "iterations": 0}
                        self.ctx["nodes"][frame["loop_key"]] = {"output": final}
                        self._event_finish(
                            ev, "success", log_input=log_input,
                            output={"iterations": 0, "mode": frame["mode"], "results": []},
                            duration_ms=int((time.monotonic() - node_started) * 1000),
                        )
                        current = self._next(node["id"], "done")
                    else:
                        # Keep this event "running" until the matching loop_end finishes all iterations.
                        ev["input"] = self._safe(log_input)
                        ev["output"] = self._safe({"iterations": len(frame["items"]), "mode": frame["mode"], "results": [], "in_progress": True})
                        self._persist_log()
                        next_body = self._next(node["id"], "body")
                        if next_body is None:
                            raise ValueError("循环体出口未连接节点")
                        current = next_body
                    continue

                handle, output, log_input = await self._exec_node(node)
                self.ctx["nodes"][node["key"]] = {"output": output}
                ev["status"] = "success"
                ev["duration_ms"] = int((time.monotonic() - node_started) * 1000)
                ev["input"] = self._safe(log_input)
                ev["output"] = self._safe(output)
                ev["finished_at"] = utcnow_iso()
                self._persist_log()
                current = self._next(node["id"], handle)
            except NodeFailure as exc:
                ev["status"] = "failed"
                ev["duration_ms"] = int((time.monotonic() - node_started) * 1000)
                ev["error"] = redact(exc.message, self.secret_values)
                if exc.log_input is not None:
                    ev["input"] = self._safe(exc.log_input)
                if exc.output is not None:
                    ev["output"] = self._safe(exc.output)
                ev["finished_at"] = utcnow_iso()
                self._persist_log()
                raise NodeExecutionError(f"节点「{node['name']}」失败：{exc.message}", output=self._final_outputs(partial=True)) from exc
            except Exception as exc:
                ev["status"] = "failed"
                ev["duration_ms"] = int((time.monotonic() - node_started) * 1000)
                ev["error"] = redact(str(exc), self.secret_values)
                ev["finished_at"] = utcnow_iso()
                self._persist_log()
                raise NodeExecutionError(f"节点「{node['name']}」失败：{exc}", output=self._final_outputs(partial=True)) from exc

        # loop_start events left running (should not happen in valid flow) are finalised by loop_end
        return {"trigger": self.inputs, "inputs": self.inputs, "vars": self.ctx.get("vars", {}), "nodes": self.ctx.get("nodes", {})}

    def _final_outputs(self, partial: bool = False) -> dict:
        return self._safe({"trigger": self.inputs, "inputs": self.inputs, "vars": self.ctx.get("vars", {}), "nodes": self.ctx.get("nodes", {})})


# ---------------------------------------------------------------------------
# Runs: lifecycle, persistence, background tasks
# ---------------------------------------------------------------------------
_running: set[str] = set()
_running_lock = asyncio.Lock()
_background_tasks: set[asyncio.Task] = set()


def create_run_row(workflow_row: dict, trigger: str, inputs: dict, *, status: str = "running", error: str | None = None, log: list | None = None) -> str:
    run_id = uuid.uuid4().hex[:16]
    now = utcnow_iso()
    finished_at = None if status == "running" else now
    duration_ms = None if status == "running" else 0
    with db() as conn:
        conn.execute(
            "INSERT INTO flow_runs(id, workflow_id, workflow_name, trigger, status, started_at, finished_at, duration_ms, inputs_json, error, log_json) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (run_id, workflow_row["id"], workflow_row["name"], trigger, status, now, finished_at, duration_ms,
             json.dumps(inputs or {}, ensure_ascii=False), error, json.dumps(log or [], ensure_ascii=False)),
        )
    return run_id


def _build_trigger_inputs(trigger_cfg: dict, overrides: dict | None, *, for_schedule: bool = False) -> dict:
    overrides = overrides if isinstance(overrides, dict) else {}
    inputs: dict[str, Any] = {}
    for item in trigger_cfg.get("inputs") or []:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key") or "").strip()
        if not key:
            continue
        if for_schedule:
            inputs[key] = item.get("default") if item.get("default") is not None else ""
        elif key in overrides and overrides[key] is not None:
            inputs[key] = overrides[key]
        elif item.get("default") is not None:
            inputs[key] = item.get("default")
        else:
            inputs[key] = ""
    if for_schedule:
        sched_values = trigger_cfg.get("schedule_values") if isinstance(trigger_cfg.get("schedule_values"), dict) else {}
        for k, v in sched_values.items():
            if k in inputs or any((i or {}).get("key") == k for i in trigger_cfg.get("inputs") or []):
                inputs[k] = v
    for item in trigger_cfg.get("inputs") or []:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key") or "").strip()
        if item.get("required") and to_text(inputs.get(key, "")).strip() == "":
            raise PackError(f"缺少必填输入：{item.get('label') or key}")
    return inputs


async def start_run(workflow_row: dict, trigger: str, inputs: dict, *, record_skip: bool = False) -> str | None:
    """Start a run in the background. Returns run_id, or None when the workflow is already running."""
    wid = workflow_row["id"]
    async with _running_lock:
        if wid in _running:
            busy = True
        else:
            busy = False
            _running.add(wid)
    if busy:
        if record_skip:
            create_run_row(
                workflow_row, trigger, inputs, status="skipped", error="上一次运行尚未结束，本次定时触发已跳过",
                log=[{"node_id": None, "node_type": "system", "node_name": "调度器", "status": "skipped", "message": "上一次运行尚未结束，本次触发跳过"}],
            )
        return None
    try:
        run_id = create_run_row(workflow_row, trigger, inputs, status="running")
    except Exception:
        async with _running_lock:
            _running.discard(wid)
        raise

    async def _task():
        started = time.monotonic()
        engine = WorkflowEngine(workflow_row, inputs, run_id)
        try:
            outputs = await engine.run()
            duration = int((time.monotonic() - started) * 1000)
            with db() as conn:
                conn.execute(
                    "UPDATE flow_runs SET status='success', finished_at=?, duration_ms=?, outputs_json=?, log_json=? WHERE id=?",
                    (utcnow_iso(), duration, json.dumps(engine._final_outputs(), ensure_ascii=False), json.dumps(engine.events, ensure_ascii=False, default=str), run_id),
                )
        except NodeExecutionError as exc:
            duration = int((time.monotonic() - started) * 1000)
            engine.finalize_open_events(exc.message)
            with db() as conn:
                conn.execute(
                    "UPDATE flow_runs SET status='failed', finished_at=?, duration_ms=?, outputs_json=?, error=?, log_json=? WHERE id=?",
                    (
                        utcnow_iso(), duration,
                        json.dumps(exc.output, ensure_ascii=False) if exc.output is not None else None,
                        exc.message, json.dumps(engine.events, ensure_ascii=False, default=str), run_id,
                    ),
                )
        except Exception as exc:  # unexpected engine bug - still finalize run
            duration = int((time.monotonic() - started) * 1000)
            engine.finalize_open_events(f"内部错误：{exc}")
            with db() as conn:
                conn.execute(
                    "UPDATE flow_runs SET status='failed', finished_at=?, duration_ms=?, outputs_json=?, error=?, log_json=? WHERE id=?",
                    (utcnow_iso(), duration, json.dumps(engine._final_outputs()), f"内部错误：{exc}", json.dumps(engine.events, ensure_ascii=False, default=str), run_id),
                )
        finally:
            async with _running_lock:
                _running.discard(wid)

    task = asyncio.create_task(_task())
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)
    return run_id


def is_workflow_running(workflow_id: str) -> bool:
    return workflow_id in _running


async def start_manual_run(workflow_row: dict, overrides: dict | None) -> str:
    definition = normalize_definition(json.loads(workflow_row["definition_json"]))
    trigger = get_trigger_node(definition)
    if not trigger:
        raise PackError("流程缺少触发器节点")
    inputs = _build_trigger_inputs(trigger.get("config") or {}, overrides, for_schedule=False)
    run_id = await start_run(workflow_row, "manual", inputs, record_skip=False)
    if run_id is None:
        raise PackError("该工作流正在运行中，请等待本次运行结束")
    return run_id


async def start_scheduled_run(workflow_row: dict) -> str | None:
    definition = normalize_definition(json.loads(workflow_row["definition_json"]))
    trigger = get_trigger_node(definition)
    if not trigger:
        return None
    try:
        inputs = _build_trigger_inputs(trigger.get("config") or {}, None, for_schedule=True)
    except PackError as exc:
        return create_run_row(
            workflow_row, "schedule", {}, status="failed", error=str(exc),
            log=[{"node_id": None, "node_type": "system", "node_name": "调度器", "status": "failed", "error": str(exc)}],
        )
    return await start_run(workflow_row, "schedule", inputs, record_skip=True)


# ---------------------------------------------------------------------------
# Schedules persistence
# ---------------------------------------------------------------------------
def rebuild_schedule(workflow_id: str, definition: dict) -> None:
    definition = normalize_definition(definition)
    trigger = get_trigger_node(definition)
    with db() as conn:
        conn.execute("DELETE FROM workflow_schedules WHERE workflow_id = ?", (workflow_id,))
        if not trigger:
            return
        cfg = trigger.get("config") or {}
        if not cfg.get("schedule_enabled"):
            return
        cron = str(cfg.get("cron") or "").strip()
        tz_name = str(cfg.get("timezone") or config.DEFAULT_TIMEZONE)
        if validate_cron(cron, tz_name):
            return
        next_run = compute_next_run(cron, tz_name)
        conn.execute(
            "INSERT INTO workflow_schedules(workflow_id, node_id, cron, timezone, next_run_at) VALUES(?,?,?,?,?)",
            (workflow_id, trigger["id"], cron, tz_name, next_run),
        )


def rebuild_all_schedules() -> None:
    with db() as conn:
        rows = conn.execute("SELECT id, definition_json FROM workflows").fetchall()
    for row in rows:
        try:
            definition = json.loads(row["definition_json"])
        except Exception:
            definition = {}
        rebuild_schedule(row["id"], definition)


def recover_stale_runs() -> int:
    with db() as conn:
        count = conn.execute(
            "UPDATE flow_runs SET status='failed', finished_at=?, error='服务重启，运行中断' WHERE status='running'",
            (utcnow_iso(),),
        ).rowcount
    return count


# ---------------------------------------------------------------------------
# Single node testing
# ---------------------------------------------------------------------------
TESTABLE_TYPES = {"http", "script", "condition", "switch", "set_var", "template"}


async def test_single_node(workflow_row: dict, node: dict, test_context: dict) -> dict:
    ntype = node.get("type")
    if ntype == "send_message":
        return {"ok": False, "error": "发送消息节点会真实推送并计入日志，请使用“手动运行”测试完整流程"}
    if ntype not in TESTABLE_TYPES:
        return {"ok": False, "error": f"该节点类型（{NODE_LABELS.get(ntype, ntype)}）不支持单独测试，请运行完整流程"}
    cfg = node.get("config") if isinstance(node.get("config"), dict) else {}
    # Reuse normal validation for the node config to catch typos early.
    temp_def = {
        "nodes": [
            {"id": "t", "key": "trigger_1", "type": "trigger", "name": "触发器", "config": {"schedule_enabled": False, "inputs": []}},
            {**node, "id": "tested", "key": node.get("key") or "tested"},
        ],
        "edges": [{"id": "e1", "source": "t", "sourceHandle": "out", "target": "tested", "targetHandle": "in"}],
    }
    _, errors = validate_workflow(temp_def)
    if errors:
        return {"ok": False, "error": "；".join(errors)}
    engine = WorkflowEngine(workflow_row, {}, "test")
    tc = test_context if isinstance(test_context, dict) else {}
    if isinstance(tc.get("trigger"), dict):
        engine.ctx["trigger"] = tc["trigger"]
        engine.ctx["inputs"] = tc["trigger"]
    if isinstance(tc.get("vars"), dict):
        engine.ctx["vars"] = dict(tc["vars"])
    if isinstance(tc.get("nodes"), dict):
        engine.ctx["nodes"] = dict(tc["nodes"])
    for key in ("item", "index"):
        if key in tc:
            engine.ctx[key] = tc[key]
    if isinstance(tc.get("loop"), dict):
        engine.ctx["loop"] = tc["loop"]
    params_def = {"id": "tested", "key": node.get("key") or "tested", "type": ntype, "name": node.get("name") or NODE_LABELS[ntype], "config": cfg}
    started = time.monotonic()
    try:
        handle, output, log_input = await engine._exec_node(params_def)
        return {
            "ok": True,
            "handle": handle,
            "output": engine._safe(output),
            "input": engine._safe(log_input),
            "duration_ms": int((time.monotonic() - started) * 1000),
            "note": "节点测试不会保存工作流，也不会写入运行记录；引用上游节点输出时请在测试上下文里手工提供 nodes。",
        }
    except NodeFailure as exc:
        return {
            "ok": False,
            "error": redact(exc.message, engine.secret_values),
            "output": engine._safe(exc.output) if exc.output is not None else None,
            "input": engine._safe(exc.log_input) if exc.log_input is not None else None,
            "note": "节点测试不会保存工作流，也不会写入运行记录。",
        }
    except Exception as exc:
        return {"ok": False, "error": redact(str(exc), engine.secret_values), "note": "节点测试不会保存工作流，也不会写入运行记录。"}
