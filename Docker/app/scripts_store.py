"""Script library storage."""
from __future__ import annotations

import json
import os
import re
import shutil
import uuid
from pathlib import Path

from . import config
from .db import db, utcnow_iso
from .messaging import workflows_using_script

STARTER_PYTHON = '''import json
import sys

# 输入：stdin 传入的 JSON 对象（脚本节点的参数）
data = json.load(sys.stdin)
name = data.get("name", "世界")
# 在这里编写你的逻辑
result = {"message": f"你好，{name}！", "received": data}
# 输出：stdout 必须是合法 JSON
print(json.dumps(result, ensure_ascii=False))
'''

STARTER_NODE = '''// 输入：stdin 传入的 JSON 对象（脚本节点的参数）
const fs = require("fs");
const raw = fs.readFileSync(0, "utf8") || "{}";
const data = JSON.parse(raw);
const name = data.name || "世界";
// 在这里编写你的逻辑
const result = { message: `你好，${name}！`, received: data };
// 输出：stdout 必须是合法 JSON
console.log(JSON.stringify(result));
'''

MAX_SCRIPT_BYTES = 512 * 1024


class ScriptError(ValueError):
    pass


def runtime_from_filename(filename: str) -> str:
    low = filename.lower()
    if low.endswith(".py"):
        return "python"
    if low.endswith(".js"):
        return "node"
    raise ScriptError("只支持 .py（Python）和 .js（Node.js）脚本文件")


def _safe_filename(filename: str, runtime: str) -> str:
    name = os.path.basename((filename or "").replace("\\", "/")).strip() or ("script.py" if runtime == "python" else "script.js")
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(". ")
    ext = ".py" if runtime == "python" else ".js"
    if not name.lower().endswith(ext):
        name += ext
    if len(name) > 120:
        name = name[: 120 - len(ext)] + ext
    return name


def _script_dir(script_id: str) -> Path:
    return config.SCRIPTS_DIR / script_id


def script_public(row: dict, include_code: bool = False) -> dict:
    row = dict(row)
    path = config.SCRIPTS_DIR / row["stored_name"]
    code = ""
    size = 0
    if path.exists():
        try:
            size = path.stat().st_size
            if include_code:
                code = path.read_text(encoding="utf-8")
        except OSError:
            pass
    out = {
        "id": row["id"],
        "name": row["name"],
        "filename": row["filename"],
        "runtime": row["runtime"],
        "description": row["description"],
        "size": size,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    if include_code:
        out["code"] = code
    return out


def list_scripts() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT * FROM scripts ORDER BY updated_at DESC").fetchall()
    return [script_public(r) for r in rows]


def get_script_row(script_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM scripts WHERE id = ?", (script_id,)).fetchone()
    return dict(row) if row else None


def get_script(script_id: str) -> dict:
    row = get_script_row(script_id)
    if not row:
        raise KeyError("脚本不存在")
    return script_public(row, include_code=True)


def create_script(filename: str, content_bytes: bytes, name: str | None = None, description: str = "") -> dict:
    if len(content_bytes) > MAX_SCRIPT_BYTES:
        raise ScriptError("脚本文件不能超过 512KB")
    runtime = runtime_from_filename(filename or "")
    safe_name = _safe_filename(filename, runtime)
    try:
        code = content_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ScriptError("脚本必须是 UTF-8 编码的文本文件") from exc
    script_name = (name or "").strip() or Path(safe_name).stem
    if len(script_name) > 80:
        raise ScriptError("脚本名称不能超过 80 个字符")
    script_id = uuid.uuid4().hex[:12]
    folder = _script_dir(script_id)
    folder.mkdir(parents=True, exist_ok=True)
    stored = f"{script_id}/{safe_name}"
    (config.SCRIPTS_DIR / stored).write_text(code, encoding="utf-8", newline="\n")
    now = utcnow_iso()
    with db() as conn:
        conn.execute(
            "INSERT INTO scripts(id, name, filename, runtime, stored_name, description, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)",
            (script_id, script_name, safe_name, runtime, stored, (description or "").strip()[:300], now, now),
        )
        row = conn.execute("SELECT * FROM scripts WHERE id = ?", (script_id,)).fetchone()
    return script_public(row, include_code=True)


def update_script(script_id: str, data: dict) -> dict:
    row = get_script_row(script_id)
    if not row:
        raise KeyError("脚本不存在")
    name = str(data.get("name", row["name"])).strip() or row["name"]
    if len(name) > 80:
        raise ScriptError("脚本名称不能超过 80 个字符")
    description = str(data.get("description", row["description"])).strip()[:300]
    path = config.SCRIPTS_DIR / row["stored_name"]
    if "code" in data and data["code"] is not None:
        code = str(data["code"])
        if len(code.encode("utf-8")) > MAX_SCRIPT_BYTES:
            raise ScriptError("脚本文件不能超过 512KB")
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(code, encoding="utf-8", newline="\n")
        os.replace(tmp, path)
    now = utcnow_iso()
    with db() as conn:
        conn.execute(
            "UPDATE scripts SET name=?, description=?, updated_at=? WHERE id=?",
            (name, description, now, script_id),
        )
        row = conn.execute("SELECT * FROM scripts WHERE id = ?", (script_id,)).fetchone()
    return script_public(row, include_code=True)


def delete_script(script_id: str) -> None:
    row = get_script_row(script_id)
    if not row:
        raise KeyError("脚本不存在")
    used = workflows_using_script(script_id)
    if used:
        raise ScriptError(f"脚本正被工作流使用：{'、'.join(used)}，请先修改工作流")
    with db() as conn:
        conn.execute("DELETE FROM scripts WHERE id = ?", (script_id,))
    shutil.rmtree(_script_dir(script_id), ignore_errors=True)
