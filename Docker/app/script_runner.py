"""Run user-uploaded Python / Node.js scripts as isolated subprocesses."""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

from . import config
from .scripts_store import ScriptError


async def _kill_process_tree(proc: asyncio.subprocess.Process) -> None:
    if proc.returncode is not None:
        return
    try:
        if os.name == "nt":
            killer = await asyncio.create_subprocess_exec(
                "taskkill", "/F", "/T", "/PID", str(proc.pid),
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
            )
            await killer.wait()
        else:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
    try:
        await asyncio.wait_for(proc.wait(), timeout=5)
    except Exception:
        pass


def find_node() -> str | None:
    """Locate the node executable.

    PATH is checked first. On Windows, Node may have been installed after this
    process started (so its inherited PATH is stale); fall back to the standard
    install locations that the official installer and nvm-windows use.
    """
    found = shutil.which("node")
    if found:
        return found
    candidates: list[str] = []
    if os.name == "nt":
        for base in (os.environ.get("ProgramFiles"), os.environ.get("ProgramW6432"), os.environ.get("ProgramFiles(x86)")):
            if base:
                candidates.append(os.path.join(base, "nodejs", "node.exe"))
        candidates.append(os.path.join("C:\\", "Program Files", "nodejs", "node.exe"))
        local = os.environ.get("LOCALAPPDATA")
        if local:
            candidates.append(os.path.join(local, "Programs", "nodejs", "node.exe"))
        nvm = os.environ.get("NVM_SYMLINK")
        if nvm:
            candidates.append(os.path.join(nvm, "node.exe"))
            candidates.append(os.path.join(nvm, "nodejs", "node.exe"))
    else:
        candidates.extend(["/usr/local/bin/node", "/usr/bin/node", "/opt/homebrew/bin/node"])
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    return None


async def run_script_file(script: dict, args: dict | None = None, timeout: int = 30) -> dict:
    """Execute script with JSON args on stdin. Returns {output, stdout, stderr, duration_ms, runtime, filename}."""
    path = config.SCRIPTS_DIR / script["stored_name"]
    if not path.exists():
        raise ScriptError("脚本文件不存在，请重新上传")
    runtime = script["runtime"]
    input_text = json.dumps(args or {}, ensure_ascii=False)
    input_bytes = input_text.encode("utf-8")
    if len(input_bytes) > 512 * 1024:
        raise ScriptError("脚本输入参数过大（超过 512KB）")
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    env["REMINDER_SCRIPT"] = "1"
    env["REMINDER_SCRIPT_RUNTIME"] = runtime
    if runtime == "python":
        cmd = [sys.executable, "-X", "utf8", str(path)]
    elif runtime == "node":
        node = find_node()
        if not node:
            raise ScriptError("未找到 Node.js，请先安装 Node.js 20+；安装后重启 start.bat（或到“系统设置 → 运行环境”点重新检测）")
        cmd = [node, str(path)]
    else:
        raise ScriptError(f"不支持的脚本运行时：{runtime}")

    create_kwargs: dict = {}
    if os.name != "nt":
        create_kwargs["start_new_session"] = True
    started = time.monotonic()
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=str(path.parent),
            env=env,
            **create_kwargs,
        )
    except FileNotFoundError as exc:
        raise ScriptError(f"无法启动脚本运行时：{exc}") from exc
    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(input=input_bytes), timeout=max(1, int(timeout)))
    except asyncio.TimeoutError:
        await _kill_process_tree(proc)
        raise ScriptError(f"脚本执行超时（{timeout} 秒）")
    duration_ms = int((time.monotonic() - started) * 1000)

    stdout = (stdout_b or b"").decode("utf-8", errors="replace")
    stderr = (stderr_b or b"").decode("utf-8", errors="replace")
    if proc.returncode != 0:
        detail = stderr.strip()[:800] or stdout.strip()[:400]
        raise ScriptError(f"脚本退出码 {proc.returncode}：{detail}")
    if len(stdout.encode("utf-8")) > 2 * 1024 * 1024:
        raise ScriptError("脚本 stdout 超过 2MB 限制")
    stripped = stdout.strip()
    if not stripped:
        raise ScriptError("脚本没有输出任何内容，stdout 必须是 JSON")
    parsed = None
    try:
        parsed = json.loads(stripped)
    except Exception:
        for line in reversed(stripped.splitlines()):
            line = line.strip()
            if not line:
                continue
            try:
                parsed = json.loads(line)
                break
            except Exception:
                continue
    if parsed is None:
        raise ScriptError(f"脚本 stdout 不是合法 JSON：{stripped[:300]}")
    return {
        "output": parsed,
        "stdout": stripped[:4000],
        "stderr": stderr.strip()[:2000],
        "duration_ms": duration_ms,
        "runtime": runtime,
        "filename": script["filename"],
    }
