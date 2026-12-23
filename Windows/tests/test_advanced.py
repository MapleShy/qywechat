"""Advanced backend tests: loops, scripts, secrets redaction, scheduler, node test, failure paths."""
from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from mock_upstream import start_mock_server  # noqa: E402

TMP = tempfile.mkdtemp(prefix="rb_adv_")
server, mock, port = start_mock_server(0)
os.environ["REMINDER_DATA_DIR"] = TMP
os.environ["WECOM_BASE_URL"] = f"http://127.0.0.1:{port}"
os.environ["ADMIN_USERNAME"] = "admin"
os.environ["ADMIN_PASSWORD"] = "TestPass123!"

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from app import wecom  # noqa: E402
from app.db import db, utcnow_iso  # noqa: E402


def check(cond, msg=""):
    if not cond:
        raise AssertionError(msg)
    print("  ok:", msg)


def wait_run(client, run_id, timeout=20):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        r = client.get(f"/api/runs/{run_id}")
        last = r.json()["run"]
        if last["status"] != "running":
            return last
        time.sleep(0.15)
    raise AssertionError(f"run timeout: {json.dumps(last, ensure_ascii=False)[:1500]}")


def node(nid, key, ntype, name, x, y, cfg):
    return {"id": nid, "key": key, "type": ntype, "name": name, "x": x, "y": y, "config": cfg}


def edge(src, handle, tgt, eid=None):
    return {"id": eid or f"e_{src}_{handle}_{tgt}", "source": src, "sourceHandle": handle, "target": tgt, "targetHandle": "in"}


def main():
    with TestClient(app) as client:
        r = client.post("/api/auth/login", json={"username": "admin", "password": "TestPass123!"})
        check(r.status_code == 200, "login")

        # robot + small pack
        r = client.post("/api/robots", json={"name": "测试群", "webhook_url": "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=adv-key-0001"})
        rid = r.json()["robot"]["id"]
        r = client.post("/api/message-packs", json={
            "name": "单条通知", "variables": [{"name": "msg", "label": "内容", "default": "默认", "required": True}],
            "items": [{"type": "text", "config": {"content": "通知：{{ msg }}"}}],
        })
        check(r.status_code == 200, r.text)
        pid = r.json()["pack"]["id"]

        print("== scripts upload ==")
        py_code = 'import json,sys\nd=json.load(sys.stdin)\nprint(json.dumps({"message": "py:" + d.get("text","") + ":" + d.get("secret","")}, ensure_ascii=False))\n'
        js_code = 'const fs=require("fs");const d=JSON.parse(fs.readFileSync(0,"utf8")||"{}");console.log(JSON.stringify({message:"js:"+d.text}));'
        r = client.post("/api/scripts", data={"name": "Python 拼接", "description": "test"}, files={"file": ("concat.py", py_code.encode(), "text/x-python")})
        check(r.status_code == 200, r.text)
        py_script = r.json()["script"]
        r = client.post("/api/scripts", data={"name": "JS 拼接"}, files={"file": ("concat.js", js_code.encode(), "text/javascript")})
        check(r.status_code == 200, r.text)
        js_script = r.json()["script"]
        r = client.post("/api/scripts", files={"file": ("evil.sh", b"echo hi", "text/plain")})
        check(r.status_code == 400, "non py/js upload rejected")

        print("== script library test endpoint ==")
        r = client.post(f"/api/scripts/{py_script['id']}/test", json={"args": {"text": "hi"}, "timeout": 15})
        check(r.status_code == 200 and r.json().get("ok") is True and r.json()["output"].get("message") == "py:hi:", f"python script test: {r.text[:300]}")
        check(r.json().get("runtime") == "python" and isinstance(r.json().get("duration_ms"), int) and "stdout" in r.json(), "script test result metadata")
        r = client.post(f"/api/scripts/{js_script['id']}/test", json={"args": {"text": "hi"}})
        check(r.status_code == 200 and r.json().get("ok") is True and r.json()["output"].get("message") == "js:hi", f"node script test: {r.text[:300]}")
        r = client.post("/api/scripts", files={"file": ("bad_exit.py", b"import sys\nprint('boom', file=sys.stderr)\nsys.exit(3)\n", "text/x-python")})
        bad_script = r.json()["script"]
        r = client.post(f"/api/scripts/{bad_script['id']}/test", json={"args": {}})
        check(r.status_code == 200 and r.json().get("ok") is False and "退出码 3" in r.json().get("error", ""), f"failed script test reports error: {r.text[:300]}")
        r = client.post("/api/scripts", files={"file": ("not_json.py", b"print('hello text')\n", "text/x-python")})
        not_json = r.json()["script"]
        r = client.post(f"/api/scripts/{not_json['id']}/test", json={"args": {}})
        check(r.status_code == 200 and r.json().get("ok") is False and "不是合法 JSON" in r.json().get("error", ""), "non-JSON stdout reported")
        r = client.post(f"/api/scripts/{py_script['id']}/test", json={"args": []})
        check(r.status_code == 400, "script test args must be JSON object")
        r = client.post(f"/api/scripts/{py_script['id']}/test", json={"args": {}, "timeout": 0})
        check(r.status_code == 400, "script test timeout out of range rejected")
        r = client.post(f"/api/scripts/{py_script['id']}/test", json={"args": {}, "timeout": "abc"})
        check(r.status_code == 400, "script test timeout must be integer")
        r = client.post("/api/scripts/missing-id/test", json={"args": {}})
        check(r.status_code == 404, "script test missing script 404")
        check(client.get("/api/runs").json()["runs"] == [], "script test does not create flow runs")
        r = client.post("/api/scripts", files={"file": ("silent.py", b"import sys\nsys.stdout.write('')\n", "text/x-python")})
        silent = r.json()["script"]
        r = client.post(f"/api/scripts/{silent['id']}/test", json={"args": {}})
        check(r.status_code == 200 and r.json().get("ok") is False and "没有输出" in r.json().get("error", ""), "empty stdout reported")

        print("== script size limit setting ==")
        r = client.get("/api/settings")
        check(r.status_code == 200 and r.json().get("script_max_bytes") == 512 * 1024, f"default script limit: {r.text[:200]}")
        check(r.json().get("script_max_bytes_min") == 1024 and r.json().get("script_max_bytes_max") == 50 * 1024 * 1024, "limit bounds returned")
        big_code = b"x = 1\n" + b"#" * (600 * 1024)
        r = client.post("/api/scripts", files={"file": ("big.py", big_code, "text/x-python")})
        check(r.status_code == 400 and "512KB" in r.json().get("detail", ""), f"600KB upload rejected at default: {r.text[:200]}")
        for bad in (None, True, "abc", 100, 512 * 1024 + 1, 60 * 1024 * 1024):
            r = client.put("/api/settings", json={"script_max_bytes": bad})
            check(r.status_code == 400, f"invalid limit rejected: {bad!r}")
        check(client.get("/api/settings").json().get("script_max_bytes") == 512 * 1024, "invalid updates do not change limit")
        r = client.put("/api/settings", json={"script_max_bytes": 1024 * 1024})
        check(r.status_code == 200 and r.json().get("script_max_bytes") == 1024 * 1024, f"limit raised to 1MB: {r.text[:200]}")
        r = client.post("/api/scripts", files={"file": ("big.py", big_code, "text/x-python")})
        check(r.status_code == 200 and r.json()["script"]["size"] > 512 * 1024, f"600KB upload accepted at 1MB: {r.text[:200]}")
        big_script = r.json()["script"]
        r = client.put("/api/settings", json={"script_max_bytes": 1024})
        check(r.status_code == 200 and r.json().get("script_max_bytes") == 1024, "limit lowered to 1KB")
        r = client.put(f"/api/scripts/{big_script['id']}", json={"name": "big", "description": "", "code": "x = 1\n" * 300})
        check(r.status_code == 400 and "1KB" in r.json().get("detail", ""), f"online save respects lowered limit: {r.text[:200]}")
        r = client.post("/api/scripts", files={"file": ("big2.py", b"x = 1\n" * 300, "text/x-python")})
        check(r.status_code == 400, "upload respects lowered limit")
        r = client.put("/api/settings", json={"script_max_bytes": 512 * 1024})
        check(r.status_code == 200 and r.json().get("script_max_bytes") == 512 * 1024, "limit restored to 512KB")
        check(client.delete(f"/api/scripts/{big_script['id']}").status_code == 200, "big test script removed")

        print("== secrets ==")
        r = client.put("/api/secrets/DEMO_TOKEN", json={"value": "tok-super-secret-987"})
        check(r.status_code == 200, "secret saved")
        r = client.get("/api/secrets")
        check("tok-super-secret-987" not in r.text and "DEMO_TOKEN" in r.text, "secret not returned")

        print("== loop workflow (foreach) ==")
        base = f"http://127.0.0.1:{port}"
        loop_def = {
            "nodes": [
                node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "inputs": [{"key": "prefix", "label": "前缀", "default": "P", "required": True, "type": "text"}]}),
                node("hl", "http_list", "http", "取列表", 0, 0, {"method": "GET", "url": base + "/mock/list", "headers": [], "query": [], "auth_type": "none", "body_type": "none", "timeout": 10, "fail_on_http_error": True}),
                node("lp", "loop_items", "loop_start", "遍历列表", 0, 0, {"mode": "foreach", "items": "{{ nodes.http_list.output.body.items }}", "max_iterations": 20, "item_var": "row", "index_var": "idx"}),
                node("tp", "tpl_item", "template", "拼接条目", 0, 0, {"template": "{{ idx }}:{{ row }}"}),
                node("le", "loop_end_1", "loop_end", "循环结束", 0, 0, {"collect": "{{ nodes.tpl_item.output.text }}"}),
                node("sm", "summary", "template", "汇总", 0, 0, {"template": "结果={{ nodes.loop_items.output.results | join(' | ') }}|前缀={{ trigger.prefix }}"}),
                node("sd", "send_1", "send_message", "发送", 0, 0, {"pack_id": pid, "robot_ids": [rid], "fail_on_error": True, "var_values": {"msg": "{{ nodes.summary.output.text }}"}}),
            ],
            "edges": [
                edge("t", "out", "hl"), edge("hl", "out", "lp"), edge("lp", "body", "tp"), edge("tp", "out", "le"),
                edge("lp", "done", "sm"), edge("sm", "out", "sd"),
            ],
        }
        r = client.post("/api/workflows", json={"name": "循环测试", "definition": loop_def})
        check(r.status_code == 200, r.text[:800])
        wf_loop = r.json()["workflow"]
        r = client.post(f"/api/workflows/{wf_loop['id']}/run", json={"inputs": {"prefix": "X"}})
        check(r.status_code == 200, r.text)
        run = wait_run(client, r.json()["run_id"])
        check(run["status"] == "success", f"loop run success: {run.get('error')} / {json.dumps(run['log'], ensure_ascii=False)[-1000:]}")
        sent = mock.sends[-1]["payload"]["text"]["content"]
        check(sent == "通知：结果=0:甲 | 1:乙 | 2:丙|前缀=X", f"loop output sent: {sent}")
        loop_ev = [e for e in run["log"] if e["node_key"] == "loop_items"][0]
        check(loop_ev["status"] == "success" and loop_ev["output"]["results"] == ["0:甲", "1:乙", "2:丙"], "loop_start event finalised with results")
        loop_end_events = [e for e in run["log"] if e["node_key"] == "loop_end_1"]
        check(len(loop_end_events) == 3, "loop_end executed 3 times")
        check("nodes" in run["outputs"] and run["outputs"]["nodes"]["loop_items"]["output"]["count"] == 3, "final outputs include loop result")

        print("== loop workflow (count) + nested loops ==")
        count_def = {
            "nodes": [
                node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "inputs": []}),
                node("lo", "outer", "loop_start", "外层计数", 0, 0, {"mode": "count", "count": 2, "max_iterations": 10, "item_var": "i", "index_var": "idx"}),
                node("li", "inner", "loop_start", "内层计数", 0, 0, {"mode": "count", "count": 3, "max_iterations": 10, "item_var": "j", "index_var": "jdx"}),
                node("tp", "cell", "template", "单元", 0, 0, {"template": "{{ i }}.{{ j }}"}),
                node("le1", "end_inner", "loop_end", "内层结束", 0, 0, {"collect": "{{ nodes.cell.output.text }}"}),
                node("le2", "end_outer", "loop_end", "外层结束", 0, 0, {"collect": "{{ nodes.inner.output.results | join(',') }}"}),
                node("sm", "summary", "template", "汇总", 0, 0, {"template": "外层={{ nodes.outer.output.results | join(' ; ') }}"}),
                node("sd", "send_1", "send_message", "发送", 0, 0, {"pack_id": pid, "robot_ids": [rid], "fail_on_error": True, "var_values": {"msg": "{{ nodes.summary.output.text }}"}}),
            ],
            "edges": [
                edge("t", "out", "lo"), edge("lo", "body", "li"), edge("li", "body", "tp"), edge("tp", "out", "le1"),
                edge("li", "done", "le2"), edge("lo", "done", "sm"), edge("sm", "out", "sd"),
            ],
        }
        r = client.post("/api/workflows", json={"name": "嵌套循环测试", "definition": count_def})
        check(r.status_code == 200, r.text[:800])
        r = client.post(f"/api/workflows/{r.json()['workflow']['id']}/run", json={"inputs": {}})
        run_nested = wait_run(client, r.json()["run_id"])
        check(run_nested["status"] == "success", f"nested loop success: {run_nested.get('error')} {json.dumps(run_nested['log'], ensure_ascii=False)[-1200:]}")
        sent = mock.sends[-1]["payload"]["text"]["content"]
        check(sent == "通知：外层=0.0,0.1,0.2 ; 1.0,1.1,1.2", f"nested loop output: {sent}")

        print("== script workflow (python + secrets redaction) ==")
        py_def = {
            "nodes": [
                node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "inputs": [{"key": "text", "label": "文本", "default": "hello", "required": True}]}),
                node("py", "py_1", "script", "Python 处理", 0, 0, {"script_id": py_script["id"], "args": [{"key": "text", "value": "{{ trigger.text }}"}, {"key": "secret", "value": "{{ secrets.DEMO_TOKEN }}"}], "timeout": 20}),
                node("sd", "send_1", "send_message", "发送", 0, 0, {"pack_id": pid, "robot_ids": [rid], "fail_on_error": True, "var_values": {"msg": "{{ nodes.py_1.output.message }}"}}),
            ],
            "edges": [edge("t", "out", "py"), edge("py", "out", "sd")],
        }
        r = client.post("/api/workflows", json={"name": "Python 脚本测试", "definition": py_def})
        check(r.status_code == 200, r.text[:600])
        wf_py = r.json()["workflow"]
        r = client.post(f"/api/workflows/{wf_py['id']}/run", json={"inputs": {"text": "hello"}})
        run_py = wait_run(client, r.json()["run_id"])
        check(run_py["status"] == "success", f"python script success: {run_py.get('error')}")
        check(mock.sends[-1]["payload"]["text"]["content"] == "通知：py:hello:tok-super-secret-987", "python script output used in message")
        run_text = json.dumps(run_py, ensure_ascii=False)
        check("tok-super-secret-987" not in run_text and "••••••" in run_text, "secret redacted in run log")
        pushes = client.get("/api/push-logs").text
        check("tok-super-secret-987" not in pushes, "secret redacted in push logs")

        print("== script workflow (node.js) ==")
        js_def = {
            "nodes": [
                node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "inputs": [{"key": "text", "label": "文本", "default": "hello"}]}),
                node("js", "js_1", "script", "JS 处理", 0, 0, {"script_id": js_script["id"], "args": [{"key": "text", "value": "{{ trigger.text }}"}], "timeout": 20}),
                node("sd", "send_1", "send_message", "发送", 0, 0, {"pack_id": pid, "robot_ids": [rid], "fail_on_error": True, "var_values": {"msg": "{{ nodes.js_1.output.message }}"}}),
            ],
            "edges": [edge("t", "out", "js"), edge("js", "out", "sd")],
        }
        r = client.post("/api/workflows", json={"name": "JS 脚本测试", "definition": js_def})
        check(r.status_code == 200, r.text[:600])
        wf_js = r.json()["workflow"]
        r = client.post(f"/api/workflows/{wf_js['id']}/run", json={"inputs": {"text": "hello"}})
        run_js = wait_run(client, r.json()["run_id"])
        check(run_js["status"] == "success", f"js script success: {run_js.get('error')}")
        check(mock.sends[-1]["payload"]["text"]["content"] == "通知：js:hello", "node script output used in message")

        print("== node test endpoint ==")
        r = client.post("/api/workflows/test-node", json={"workflow_id": wf_loop["id"], "node": node("x", "test_http", "http", "测试 HTTP", 0, 0, {"method": "GET", "url": base + "/mock/echo?k=v", "headers": [], "query": [], "auth_type": "none", "body_type": "none", "timeout": 5, "fail_on_http_error": True}), "context": {}})
        check(r.status_code == 200 and r.json()["ok"] and r.json()["output"]["body"]["echo"]["k"] == ["v"], f"http node test: {r.text[:300]}")
        r = client.post("/api/workflows/test-node", json={"workflow_id": wf_py["id"], "node": node("y", "test_py", "script", "测试脚本", 0, 0, {"script_id": py_script["id"], "args": [{"key": "text", "value": "{{ trigger.text }}"}], "timeout": 10}), "context": {"trigger": {"text": "unit"}}})
        check(r.status_code == 200 and r.json()["ok"] and r.json()["output"]["message"].startswith("py:unit:"), f"script node test: {r.text[:300]}")
        r = client.post("/api/workflows/test-node", json={"workflow_id": wf_py["id"], "node": node("z", "test_send", "send_message", "发送", 0, 0, {"pack_id": pid, "robot_ids": [rid]}), "context": {}})
        check(r.json()["ok"] is False and "手动运行" in r.json()["error"], "send node not testable standalone")

        print("== failure path: HTTP 500 ==")
        fail_def = {
            "nodes": [
                node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "inputs": []}),
                node("h", "http_fail", "http", "调用失败接口", 0, 0, {"method": "GET", "url": base + "/mock/error", "headers": [], "query": [], "auth_type": "none", "body_type": "none", "timeout": 10, "fail_on_http_error": True}),
            ],
            "edges": [edge("t", "out", "h")],
        }
        r = client.post("/api/workflows", json={"name": "失败路径测试", "definition": fail_def})
        wf_fail = r.json()["workflow"]
        r = client.post(f"/api/workflows/{wf_fail['id']}/run", json={"inputs": {}})
        run_fail = wait_run(client, r.json()["run_id"])
        check(run_fail["status"] == "failed" and "HTTP 500" in (run_fail.get("error") or ""), f"failed run recorded: {run_fail.get('error')}")
        fail_ev = [e for e in run_fail["log"] if e["node_key"] == "http_fail"][0]
        check(fail_ev["status"] == "failed" and fail_ev["output"]["body"]["error"] == "boom", "failure event keeps response body")

        print("== scheduler ==")
        sched_def = {
            "nodes": [
                node("t", "trigger_1", "trigger", "定时触发", 0, 0, {"schedule_enabled": True, "cron": "* * * * *", "timezone": "Asia/Shanghai", "inputs": []}),
                node("sd", "send_1", "send_message", "定时发送", 0, 0, {"pack_id": pid, "robot_ids": [rid], "fail_on_error": True, "static_values": {"msg": "定时任务跑通了"}}),
            ],
            "edges": [edge("t", "out", "sd")],
        }
        r = client.post("/api/workflows", json={"name": "定时测试", "definition": sched_def})
        check(r.status_code == 200, r.text[:600])
        wf_sched = r.json()["workflow"]
        check(wf_sched["schedule"]["enabled"] and wf_sched["schedule"]["next_run_at"], "schedule row created with next_run_at")
        r = client.get("/api/workflows/cron-preview", params={"cron": "*/15 * * * *", "timezone": "Asia/Shanghai"})
        check(r.status_code == 200 and len(r.json()["items"]) == 5, "cron preview")
        with db() as conn:
            conn.execute("UPDATE workflow_schedules SET next_run_at = '2000-01-01T00:00:00.000Z' WHERE workflow_id = ?", (wf_sched["id"],))
        deadline = time.time() + 8
        sched_runs = []
        while time.time() < deadline:
            runs = client.get("/api/runs", params={"workflow_id": wf_sched["id"]}).json()["runs"]
            sched_runs = [x for x in runs if x["trigger"] == "schedule"]
            if sched_runs and sched_runs[0]["status"] != "running":
                break
            time.sleep(0.25)
        check(bool(sched_runs) and sched_runs[0]["status"] == "success", f"scheduled run executed: {sched_runs[:2]}")
        sched_run = client.get(f"/api/runs/{sched_runs[0]['id']}").json()["run"]
        check(sched_run["status"] == "success", f"scheduled run details: {sched_run.get('error')}")
        check(mock.sends[-1]["payload"]["text"]["content"] == "通知：定时任务跑通了", "scheduled push content")
        detail = client.get(f"/api/workflows/{wf_sched['id']}").json()["workflow"]
        from app.db import parse_iso, utcnow
        nxt = parse_iso(detail["schedule"]["next_run_at"])
        check(nxt is not None and nxt > utcnow(), f"next run advanced into future: {detail['schedule']['next_run_at']}")
        time.sleep(2.5)
        runs2 = [x for x in client.get("/api/runs", params={"workflow_id": wf_sched["id"]}).json()["runs"] if x["trigger"] == "schedule"]
        check(len(runs2) == len(sched_runs), "schedule does not catch up or double-fire")
        # disable schedule via PATCH -> scheduler must not run it
        r = client.patch(f"/api/workflows/{wf_sched['id']}", json={"enabled": False})
        check(r.status_code == 200 and r.json()["workflow"]["enabled"] is False, "workflow disable")

        print("== retention purge ==")
        old = "2020-01-01T00:00:00.000Z"
        with db() as conn:
            conn.execute("INSERT INTO flow_runs(id, workflow_id, workflow_name, trigger, status, started_at) VALUES('oldrun', ?, 'old', 'manual', 'success', ?)", (wf_sched["id"], old))
            conn.execute("INSERT INTO push_logs(id, source, robot_name, pack_name, status, created_at) VALUES('oldpush', 'manual', 'old', 'old', 'success', ?)", (old,))
        r = client.post("/api/maintenance/purge-logs")
        check(r.status_code == 200 and r.json()["flow_runs"] >= 1 and r.json()["push_logs"] >= 1, f"purge result: {r.json()}")
        check(client.get("/api/runs/oldrun").status_code == 404, "old run purged")

        print("== count loop start/step + inline workflow message ==")
        wf_counter_def = {
            "version": 1,
            "nodes": [
                node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "cron": "0 9 * * *", "timezone": "Asia/Shanghai", "inputs": []}),
                node("l", "loop_1", "loop_start", "计数 1..5", 0, 0, {"mode": "count", "count": 3, "start": 1, "step": 2, "max_iterations": 10, "item_var": "i", "index_var": "j"}),
                node("s", "send_1", "send_message", "直接编辑发送", 0, 0, {"source": "inline", "inline_type": "text", "inline_config": {"content": "轮次 {{ j }} 值 {{ i }} / {{ loop.index }}"}, "robot_ids": [rid], "fail_on_error": True}),
                node("le", "loopend_1", "loop_end", "循环结束", 0, 0, {"collect": "{{ i }}"}),
            ],
            "edges": [edge("t", "out", "l"), edge("l", "body", "s"), edge("s", "out", "le")],
        }
        r = client.post("/api/workflows", json={"name": "计数循环直接发", "definition": wf_counter_def})
        check(r.status_code == 200, r.text[:500])
        wf_counter = r.json()["workflow"]
        before = len(mock.sends)
        r = client.post(f"/api/workflows/{wf_counter['id']}/run", json={"inputs": {}})
        run_counter = wait_run(client, r.json()["run_id"])
        check(run_counter["status"] == "success", f"count loop + inline run success: {run_counter.get('error')}")
        got = [x["payload"]["text"]["content"] for x in mock.sends[before:]]
        check(got == ["轮次 1 值 1 / 1", "轮次 3 值 3 / 3", "轮次 5 值 5 / 5"], f"start=1 step=2 counter values: {got}")
        check(mock.sends[-1]["key"] == "adv-key-0001", "inline workflow send uses bare webhook key")
        ilog = client.get("/api/push-logs").json()["logs"][0]
        check(ilog["source"] == "workflow" and ilog["pack_name"] == "流程内消息" and ilog["pack_id"] is None and ilog["msgtype"] == "text", "inline send logged as workflow / 流程内消息")
        # inline message also supports other types & template rendering of inline markdown
        wf_inline_md = {
            "version": 1,
            "nodes": [
                node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "cron": "0 9 * * *", "timezone": "Asia/Shanghai", "inputs": [{"key": "title", "label": "标题", "default": "周报", "required": True}]}),
                node("s", "send_1", "send_message", "发 markdown", 0, 0, {"source": "inline", "inline_type": "markdown", "inline_config": {"content": "# {{ trigger.title }}\n> 流程内直接发送，不需要消息包"}, "robot_ids": [rid], "fail_on_error": True}),
            ],
            "edges": [edge("t", "out", "s")],
        }
        r = client.post("/api/workflows", json={"name": "内联 Markdown", "definition": wf_inline_md})
        check(r.status_code == 200, r.text[:400])
        r = client.post(f"/api/workflows/{r.json()['workflow']['id']}/run", json={"inputs": {"title": "今日提醒"}})
        run_md = wait_run(client, r.json()["run_id"])
        check(run_md["status"] == "success" and mock.sends[-1]["payload"]["msgtype"] == "markdown" and mock.sends[-1]["payload"]["markdown"]["content"].startswith("# 今日提醒"), "inline markdown rendered from trigger input")
        # validation: inline needs robots + valid type; bad start rejected
        bad_inline = {"version": 1, "nodes": [
            node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "cron": "0 9 * * *", "timezone": "Asia/Shanghai", "inputs": []}),
            node("s", "send_1", "send_message", "发", 0, 0, {"source": "inline", "inline_type": "text", "inline_config": {"content": "hi"}, "robot_ids": []}),
        ], "edges": [edge("t", "out", "s")]}
        r = client.post("/api/workflows", json={"name": "bad inline", "definition": bad_inline})
        check(r.status_code == 422 and "至少选择一个目标群机器人" in r.text, "inline send requires robot")
        bad_start = {"version": 1, "nodes": [
            node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "cron": "0 9 * * *", "timezone": "Asia/Shanghai", "inputs": []}),
            node("l", "loop_1", "loop_start", "计数", 0, 0, {"mode": "count", "count": 2, "start": "abc", "step": 1, "item_var": "i", "index_var": "j"}),
        ], "edges": [edge("t", "out", "l")]}
        r = client.post("/api/workflows", json={"name": "bad start", "definition": bad_start})
        check(r.status_code == 422 and "循环起始值必须是数字" in r.text, "non-numeric loop start rejected")

        print("== auto numeric conversion in templates ==")
        from app.templating import eval_expr, render_text
        tctx = {
            "vars": {"i": "1", "f": "2.5", "code": "007", "word": "abc"},
            "trigger": {"n": " 5 "},
            "nodes": {"h": {"output": {"body": {"count": "10"}}}},
        }
        check(eval_expr("vars.i + 1", tctx) == 2, "string '1' + 1 auto-converts to 2")
        check(eval_expr("1 + vars.i", tctx) == 2, "1 + string '1' auto-converts to 2")
        check(eval_expr("vars.i + vars.i", tctx) == 2, "two numeric strings add as numbers")
        check(eval_expr("vars.f * 2", tctx) == 5, "decimal string * 2 -> 5")
        check(eval_expr("trigger.n - 2", tctx) == 3, "padded numeric string subtracts")
        check(eval_expr("nodes.h.output.body.count / 2", tctx) == 5, "nested numeric string divides")
        check(eval_expr("vars.i > 0", tctx) is True and eval_expr("vars.code + 2", tctx) == 9, "ordering + leading-zero numeric string")
        check(eval_expr("vars.code", tctx) == "007" and eval_expr("vars.word + '!'", tctx) == "abc!", "plain display / text concat preserved")
        check(render_text("第 {{ vars.i }} 次 / 下一 {{ vars.i + 1 }}", tctx) == "第 1 次 / 下一 2", "mixed text template")
        wf_auto_def = {
            "version": 1,
            "nodes": [
                node("t", "trigger_1", "trigger", "手动触发", 0, 0, {"schedule_enabled": False, "cron": "0 9 * * *", "timezone": "Asia/Shanghai", "inputs": [{"key": "n", "label": "起始", "default": "5", "required": True}]}),
                node("s1", "var_i", "set_var", "i 设 1", 0, 0, {"name": "i", "value_type": "auto", "value": "1"}),
                node("s2", "var_j", "set_var", "i 加一", 0, 0, {"name": "j", "value_type": "auto", "value": "{{ vars.i + 1 }}"}),
                node("tp", "tpl_1", "template", "拼接", 0, 0, {"template": "{{ trigger.n }}|{{ vars.i + 1 }}|{{ nodes.var_j.output.value }}|{{ trigger.n * 2 }}"}),
            ],
            "edges": [edge("t", "out", "s1"), edge("s1", "out", "s2"), edge("s2", "out", "tp")],
        }
        r = client.post("/api/workflows", json={"name": "自动转数字", "definition": wf_auto_def})
        check(r.status_code == 200, r.text[:400])
        r = client.post(f"/api/workflows/{r.json()['workflow']['id']}/run", json={"inputs": {"n": "5"}})
        run_auto = wait_run(client, r.json()["run_id"])
        check(run_auto["status"] == "success", f"auto conversion workflow run success: {run_auto.get('error')}")
        check(run_auto["outputs"]["vars"].get("j") == 2, f"set_var j = vars.i + 1 stored as 2: {run_auto['outputs']['vars']}")
        check(run_auto["outputs"]["nodes"]["tpl_1"]["output"]["text"] == "5|2|2|10", f"template arithmetic rendered: {run_auto['outputs']['nodes']['tpl_1']['output']}")

        print("== instant message ==")
        r = client.post("/api/instant/send", json={"type": "text", "config": {"content": "即时消息 {{not_a_var}}", "mentioned_list": [], "mentioned_mobile_list": []}, "robot_ids": [rid]})
        check(r.status_code == 200 and r.json()["result"]["ok"] and r.json()["result"]["sent"] == 1, f"instant text sent: {r.text[:300]}")
        check(mock.sends[-1]["payload"]["text"]["content"] == "即时消息 {{not_a_var}}", "instant text kept literal (no template rendering)")
        check(mock.sends[-1]["key"] == "adv-key-0001", "instant send uses bare webhook key")
        inst = r.json()["result"]["results"][0]
        check(inst["robot_id"] == rid and inst["msgtype"] == "text" and inst["log_id"], "instant result item")
        r = client.post("/api/instant/send", json={"type": "markdown_v2", "config": {"content": "| 列1 | 列2 |\n| --- | --- |\n| a | b |"}, "robot_ids": [rid]})
        check(r.status_code == 200 and mock.sends[-1]["payload"]["msgtype"] == "markdown_v2", "instant markdown_v2 sent")
        r = client.post("/api/instant/send", json={"type": "text", "config": {"content": "   "}, "robot_ids": [rid]})
        check(r.status_code == 400 and "不能为空" in r.text, "instant empty text rejected")
        r = client.post("/api/instant/send", json={"type": "markdown", "config": {"content": "# hi"}, "robot_ids": []})
        check(r.status_code == 400, "instant requires at least one robot")
        r = client.post("/api/instant/send", json={"type": "nope", "config": {}, "robot_ids": [rid]})
        check(r.status_code == 400, "instant rejects unknown type")
        ilogs = client.get("/api/push-logs", params={"source": "instant"}).json()["logs"]
        check(len(ilogs) >= 2 and ilogs[0]["source"] == "instant" and ilogs[0]["pack_name"] == "即时消息" and ilogs[0]["pack_id"] is None, "instant push logs recorded under source=instant")
        r = client.post("/api/instant/send", json={"type": "text", "config": {"content": "不应出现"}, "robot_ids": [rid], "name": "x"})
        check(r.status_code == 200 and client.get("/api/message-packs").json()["packs"] and all(p["name"] != "x" for p in client.get("/api/message-packs").json()["packs"]), "instant send saves no pack")

        print("== usage guards ==")
        r = client.delete(f"/api/message-packs/{pid}")
        check(r.status_code == 409 and "工作流" in r.text, "pack used by workflow cannot be deleted")
        r = client.delete(f"/api/scripts/{py_script['id']}")
        check(r.status_code == 409, "script used by workflow cannot be deleted")
        r = client.delete(f"/api/robots/{rid}")
        check(r.status_code == 409, "robot used by workflow cannot be deleted")

        print("== node lookup fallback ==")
        import unittest.mock as um
        from app import script_runner
        with um.patch("app.script_runner.shutil.which", return_value="/fake/from/path/node") as m:
            check(script_runner.find_node() == "/fake/from/path/node", "find_node prefers node from PATH")
        if os.name == "nt":
            fake_root = Path(tempfile.mkdtemp(prefix="rb_node_"))
            fake_node = fake_root / "nodejs" / "node.exe"
            fake_node.parent.mkdir(parents=True, exist_ok=True)
            fake_node.write_bytes(b"")
            with um.patch("app.script_runner.shutil.which", return_value=None), um.patch.dict(script_runner.os.environ, {"ProgramFiles": str(fake_root)}):
                found = script_runner.find_node()
            check(found == str(fake_node), f"find_node falls back to standard install dir when PATH is stale: {found}")
        with um.patch("app.script_runner.shutil.which", return_value=None), um.patch.object(script_runner.os, "name", "posix"), um.patch.dict(script_runner.os.environ, {"PATH": ""}, clear=False), um.patch("app.script_runner.os.path.isfile", return_value=False):
            check(script_runner.find_node() is None, "find_node returns None when node is really missing")

        print("== rate limiter unit ==")
        limiter = wecom.RobotRateLimiter(limit=2, window=0.35)
        async def run_limiter():
            t0 = time.monotonic()
            for _ in range(3):
                await limiter.acquire("robot-x")
            return time.monotonic() - t0
        elapsed = asyncio.run(run_limiter())
        check(0.3 <= elapsed < 1.2, f"rate limiter waited {elapsed:.2f}s for 3rd slot (limit 2 / 0.35s)")

        print("\nALL ADVANCED TESTS PASSED")


if __name__ == "__main__":
    try:
        main()
    finally:
        server.shutdown()
