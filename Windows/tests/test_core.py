"""Core backend smoke/integration tests. Run with: .venv/Scripts/python.exe tests/test_core.py"""
from __future__ import annotations

import base64
import hashlib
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

TMP = tempfile.mkdtemp(prefix="rb_test_")
server, mock, port = start_mock_server(0)
os.environ["REMINDER_DATA_DIR"] = TMP
os.environ["WECOM_BASE_URL"] = f"http://127.0.0.1:{port}"
os.environ["UPDATE_CHECK_URL"] = f"http://127.0.0.1:{port}/mock/latest-release"
os.environ["ADMIN_USERNAME"] = "admin"
os.environ["ADMIN_PASSWORD"] = "TestPass123!"

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from app.templating import render_text  # noqa: E402

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3vAwAAAABJRU5ErkJggg=="
)
WAV = b"#!AMR\n" + b"\x00" * 64


def check(cond, msg=""):
    if not cond:
        raise AssertionError(msg)
    print("  ok:", msg)


def wait_run(client, run_id, timeout=15):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        r = client.get(f"/api/runs/{run_id}")
        assert r.status_code == 200, r.text
        last = r.json()["run"]
        if last["status"] not in ("running",):
            return last
        time.sleep(0.15)
    raise AssertionError(f"run timeout: {last}")


def main():
    with TestClient(app) as client:
        print("== auth ==")
        r = client.get("/api/health")
        check(r.status_code == 200, "health")
        r = client.get("/api/auth/status")
        st = r.json()
        check(st["authenticated"] is False and st["needs_setup"] is False, "env admin bootstrapped")
        r = client.get("/api/robots")
        check(r.status_code == 401, "unauthorized blocked")
        r = client.post("/api/auth/login", json={"username": "admin", "password": "TestPass123!"})
        check(r.status_code == 200, "login")
        r = client.get("/api/auth/me")
        check(r.json()["username"] == "admin", "me")
        r = client.get("/api/changelog")
        ch = r.json()
        check(
            r.status_code == 200 and ch.get("version") and ch.get("entries")
            and ch["entries"][0].get("version") == ch["version"],
            "changelog matches current version",
        )
        r = client.get("/api/update/check")
        upd = r.json()
        check(r.status_code == 200, r.text)
        check(
            upd.get("current") == ch["version"] and upd.get("latest") == "9.9.9"
            and upd.get("has_update") is True and upd.get("release_url", "").endswith("/v9.9.9"),
            "update check reports newer release without triggering an update",
        )

        print("== robots ==")
        wh = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-key-1234"
        r = client.post("/api/robots", json={"name": "测试群", "webhook_url": wh, "note": "demo"})
        check(r.status_code == 200, r.text)
        robot = r.json()["robot"]
        rid = robot["id"]
        check("test-key-1234" not in json.dumps(robot), "webhook secret masked in API")
        r = client.get("/api/robots")
        check("test-key-1234" not in r.text, "webhook secret masked in list")
        r = client.post(f"/api/robots/{rid}/test")
        check(r.status_code == 200 and r.json()["ok"] is True, f"test push works: {r.text[:200]}")
        check(mock.sends[-1]["payload"]["msgtype"] == "text" and "测试成功" in mock.sends[-1]["payload"]["text"]["content"], "test message content")
        check(mock.sends[-1]["key"] == "test-key-1234", f"test push sends bare webhook key, got {mock.sends[-1]['key']!r}")
        # second robot for the C branch, so the 20 msg/min rate limit of robot 1 is not exhausted by the test
        r = client.post("/api/robots", json={"name": "测试群二", "webhook_url": "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-key-5678"})
        rid2 = r.json()["robot"]["id"]

        print("== media ==")
        r = client.post("/api/media", data={"kind": "image"}, files={"file": ("tiny.png", PNG_1X1, "image/png")})
        check(r.status_code == 200, r.text)
        img = r.json()["media"]
        r = client.post("/api/media", data={"kind": "file"}, files={"file": ("report.txt", b"hello wecom file", "text/plain")})
        check(r.status_code == 200, r.text)
        fil = r.json()["media"]
        r = client.post("/api/media", data={"kind": "voice"}, files={"file": ("voice.amr", WAV, "audio/amr")})
        check(r.status_code == 200, r.text)
        voic = r.json()["media"]
        r = client.post("/api/media", data={"kind": "image"}, files={"file": ("bad.png", b"not an image", "image/png")})
        check(r.status_code == 400, "invalid image rejected")

        print("== message pack all 8 types ==")
        card = {
            "card_type": "text_notice",
            "main_title": {"title": "提醒：{{name}}", "desc": "来自企微提醒台"},
            "sub_title_text": "请及时处理 {{name}} 的提醒",
            "card_action": {"type": 1, "url": "https://example.com"},
        }
        pack_payload = {
            "name": "全类型测试包",
            "description": "8 种消息组合",
            "variables": [{"name": "name", "label": "姓名", "default": "世界", "required": True}],
            "items": [
                {"type": "text", "config": {"content": "你好，{{name}}", "mentioned_list": ["@all"], "mentioned_mobile_list": []}},
                {"type": "markdown", "config": {"content": "# 标题\n> 你好 **{{name}}**"}},
                {"type": "markdown_v2", "config": {"content": "## 表格\n| 项目 | 值 |\n| --- | --- |\n| 姓名 | {{name}} |"}},
                {"type": "image", "config": {"media_ref": img["id"], "media_name": img["filename"]}},
                {"type": "news", "config": {"articles": [{"title": "图文标题", "description": "描述", "url": "https://example.com", "picurl": ""}]}},
                {"type": "file", "config": {"media_ref": fil["id"], "media_name": fil["filename"]}},
                {"type": "voice", "config": {"media_ref": voic["id"], "media_name": voic["filename"]}},
                {"type": "template_card", "config": {"card_json": json.dumps(card, ensure_ascii=False)}},
            ],
        }
        r = client.post("/api/message-packs", json=pack_payload)
        check(r.status_code == 200, r.text[:500])
        pack = r.json()["pack"]
        pid = pack["id"]
        check(len(pack["items"]) == 8, "8 items saved")
        r = client.post("/api/message-packs", json={**pack_payload, "items": [{"type": "text", "config": {"content": "x" * 3000}}]})
        check(r.status_code == 400 and "2048" in r.text, "text byte limit validated")

        r = client.post("/api/message-packs/summary", json={"name": pack["name"], "items": pack["items"], "variables": pack["variables"], "values": {"name": "小明"}})
        check(r.status_code == 200 and "小明" in r.json()["markdown"] and "消息摘要" in r.json()["markdown"], "markdown summary generated")

        before = len(mock.sends)
        r = client.post(f"/api/message-packs/{pid}/send", json={"robot_ids": [rid], "variables": {"name": "小明"}})
        check(r.status_code == 200, r.text[:500])
        result = r.json()["result"]
        check(result["ok"] and result["sent"] == 8 and result["failed"] == 0, f"manual send all 8: {json.dumps(result, ensure_ascii=False)[:400]}")
        sends = mock.sends[before:]
        types = [s["payload"]["msgtype"] for s in sends]
        check(types == ["text", "markdown", "markdown_v2", "image", "news", "file", "voice", "template_card"], f"payload order/types: {types}")
        check(all(s["key"] == "test-key-1234" for s in sends), f"pack sends use bare webhook key: {[s['key'] for s in sends]}")
        check(all(u["key"] == "test-key-1234" for u in mock.uploads), "media upload uses bare webhook key")
        check(sends[0]["payload"]["text"]["content"] == "你好，小明" and sends[0]["payload"]["text"]["mentioned_list"] == ["@all"], "text rendered + mentions")
        img_payload = sends[3]["payload"]["image"]
        check(img_payload["md5"] == hashlib.md5(PNG_1X1).hexdigest() and base64.b64decode(img_payload["base64"]) == PNG_1X1, "image base64/md5")
        check(sends[5]["payload"]["file"]["media_id"] == "mock_media_file" and sends[6]["payload"]["voice"]["media_id"] == "mock_media_voice", "file/voice uploaded and media_id used")
        check(sorted(u["type"] for u in mock.uploads) == ["file", "voice"], "upload endpoints called with right types")
        check(sends[7]["payload"]["template_card"]["main_title"]["title"] == "提醒：小明" and sends[7]["payload"]["template_card"]["sub_title_text"] == "请及时处理 小明 的提醒", "template_card rendered")
        logs = client.get("/api/push-logs").json()["logs"]
        check(len(logs) >= 9 and logs[0]["source"] == "manual" and logs[0]["status"] == "success", "push logs recorded")
        detail = client.get(f"/api/push-logs/{logs[0]['id']}").json()["log"]
        check(detail["request"]["msgtype"] == "template_card" and detail["response"]["errcode"] == 0, "push log detail")

        print("== workflow: HTTP + switch branching ==")
        base = f"http://127.0.0.1:{port}"

        def node(nid, key, ntype, name, x, y, cfg):
            return {"id": nid, "key": key, "type": ntype, "name": name, "x": x, "y": y, "config": cfg}

        trigger = node("t", "trigger_1", "trigger", "手动触发", 40, 200, {
            "schedule_enabled": False, "cron": "0 9 * * *", "timezone": "Asia/Shanghai",
            "inputs": [{"key": "route", "label": "路线", "default": "b", "required": True}],
        })
        h_a = node("a", "http_a", "http", "调用 A 接口", 260, 200, {"method": "GET", "url": base + "/mock/a?route={{ trigger.route }}", "headers": [], "query": [], "auth_type": "none", "body_type": "none", "timeout": 10, "fail_on_http_error": True})
        sw = node("sw", "switch_1", "switch", "根据 A 返回选择", 480, 180, {"cases": [
            {"name": "返回 b", "logic": "and", "rules": [{"left": "{{ nodes.http_a.output.body.next }}", "op": "eq", "right": "b"}]},
            {"name": "返回 c", "logic": "and", "rules": [{"left": "{{ nodes.http_a.output.body.next }}", "op": "eq", "right": "c"}]},
        ]})
        h_b = node("hb", "http_b", "http", "调用 B 接口", 760, 80, {"method": "GET", "url": base + "/mock/b", "headers": [], "query": [], "auth_type": "none", "body_type": "none", "timeout": 10, "fail_on_http_error": True})
        tpl_b = node("tb", "tpl_b", "template", "拼接 B 消息", 980, 80, {"template": "B路线：{{ nodes.http_b.output.body.city }} {{ nodes.http_b.output.body.temperature }}℃"})
        send_b = node("sb", "send_b", "send_message", "发送 B 消息", 1200, 80, {"pack_id": pid, "robot_ids": [rid], "fail_on_error": True, "var_values": {"name": "{{ nodes.tpl_b.output.text }}"}, "static_values": {}})
        h_c = node("hc", "http_c", "http", "调用 C 接口", 760, 320, {"method": "GET", "url": base + "/mock/c", "headers": [], "query": [], "auth_type": "none", "body_type": "none", "timeout": 10, "fail_on_http_error": True})
        tpl_c = node("tc", "tpl_c", "template", "拼接 C 消息", 980, 320, {"template": "C路线：{{ nodes.http_c.output.body.city }} {{ nodes.http_c.output.body.temperature }}℃"})
        send_c = node("sc", "send_c", "send_message", "发送 C 消息", 1200, 320, {"pack_id": pid, "robot_ids": [rid2], "fail_on_error": True, "var_values": {"name": "{{ nodes.tpl_c.output.text }}"}, "static_values": {}})
        edges = [
            {"id": "e1", "source": "t", "sourceHandle": "out", "target": "a", "targetHandle": "in"},
            {"id": "e2", "source": "a", "sourceHandle": "out", "target": "sw", "targetHandle": "in"},
            {"id": "e3", "source": "sw", "sourceHandle": "case_0", "target": "hb", "targetHandle": "in"},
            {"id": "e4", "source": "hb", "sourceHandle": "out", "target": "tb", "targetHandle": "in"},
            {"id": "e5", "source": "tb", "sourceHandle": "out", "target": "sb", "targetHandle": "in"},
            {"id": "e6", "source": "sw", "sourceHandle": "case_1", "target": "hc", "targetHandle": "in"},
            {"id": "e7", "source": "hc", "sourceHandle": "out", "target": "tc", "targetHandle": "in"},
            {"id": "e8", "source": "tc", "sourceHandle": "out", "target": "sc", "targetHandle": "in"},
        ]
        defn = {"nodes": [trigger, h_a, sw, h_b, tpl_b, send_b, h_c, tpl_c, send_c], "edges": edges}
        r = client.post("/api/workflows", json={"name": "分支测试", "definition": defn})
        check(r.status_code == 200, r.text[:800])
        wf = r.json()["workflow"]
        wid = wf["id"]
        r = client.post(f"/api/workflows/{wid}/run", json={"inputs": {"route": "b"}})
        check(r.status_code == 200, r.text)
        run = wait_run(client, r.json()["run_id"])
        check(run["status"] == "success", f"branch b run success: {run.get('error')}")
        # last pack sent 8 native messages; check the first one (text)
        last8 = mock.sends[-8:]
        b_texts = [s["payload"]["text"]["content"] for s in last8 if s["payload"]["msgtype"] == "text"]
        check(b_texts and b_texts[0] == "你好，B路线：上海 26℃", f"B branch text: {b_texts}")
        paths = [rq["path"] for rq in mock.requests if rq["path"].startswith("/mock/")]
        check("/mock/b" in paths and "/mock/a" in paths, "called A then B")
        step_names = [e.get("node_name") for e in run["log"]]
        check("调用 C 接口" not in step_names and "调用 B 接口" in step_names, f"only B branch executed: {step_names}")

        r = client.post(f"/api/workflows/{wid}/run", json={"inputs": {"route": "c"}})
        check(r.status_code == 200, r.text)
        run_c = wait_run(client, r.json()["run_id"])
        check(run_c["status"] == "success", f"branch c run success: {run_c.get('error')}")
        last8 = mock.sends[-8:]
        c_texts = [s["payload"]["text"]["content"] for s in last8 if s["payload"]["msgtype"] == "text"]
        check(c_texts and c_texts[0] == "你好，C路线：广州 31℃", f"C branch text: {c_texts}")

        print("== validation guard ==")
        cycle = {"nodes": defn["nodes"], "edges": defn["edges"] + [{"id": "bad", "source": "sc", "sourceHandle": "out", "target": "a", "targetHandle": "in"}]}
        r = client.put(f"/api/workflows/{wid}", json={"name": "分支测试", "definition": cycle})
        check(r.status_code == 422 and "环形" in r.text, "cycle rejected")
        r = client.post("/api/workflows", json={"name": "bad", "definition": {"nodes": [trigger, {**h_b, "id": "x"}], "edges": []}})
        check(r.status_code == 422 and "不可达" in r.text, "unreachable node rejected")

        print("== workflow export/import ==")
        r = client.get(f"/api/workflows/{wid}/export")
        exported = r.json()
        check(
            r.status_code == 200 and exported.get("format") == "qywechat-workflow"
            and exported.get("format_version") == 1
            and exported.get("workflow", {}).get("definition", {}).get("nodes"),
            "workflow export payload",
        )
        r = client.post("/api/workflows/import", json=exported)
        check(r.status_code == 200 and r.json()["workflow"]["name"] == "分支测试", r.text[:500])
        imported = r.json()["workflow"]
        check(imported["id"] != wid and imported["node_count"] == wf["node_count"], "workflow imported as a new workflow")

        sample = json.loads((ROOT / "examples" / "workflows" / "95598-daily-usage.qywechat-workflow.json").read_text(encoding="utf-8"))
        r = client.post("/api/workflows/import", json=sample)
        check(r.status_code == 200, r.text[:800])
        usage_wf = r.json()["workflow"]
        usage_nodes = usage_wf["definition"]["nodes"]
        check(usage_wf["node_count"] == 17, "95598 workflow has 17 nodes")
        check(
            sum(1 for n in usage_nodes if n["type"] == "delay" and n["config"].get("seconds") == 14400) == 3,
            "95598 workflow uses three direct 4-hour delays",
        )
        check(
            usage_wf["schedule"]["enabled"] and usage_wf["schedule"]["cron"] == "0 8 * * *",
            "95598 workflow keeps the 08:00 schedule",
        )
        usage_send = next(n for n in usage_nodes if n["key"] == "send8")
        sample_rows = [
            {"date": f"2026-12-{23 - i:02d}", "usage_kwh": 12.34 + i, "peak_kwh": 4.5, "valley_kwh": 3.1, "flat_kwh": 4.2, "tip_kwh": 0.5}
            for i in range(7)
        ]
        rendered = render_text(
            usage_send["config"]["inline_config"]["content"],
            {"nodes": {"query8": {"output": {"account_no": "1234567890", "yesterday": "2026-12-23", "last_7_days": sample_rows}}}},
        )
        check(
            all(f"2026-12-{day:02d}" in rendered for day in range(17, 24))
            and "2026-12-23（昨日）" in rendered and "总 " in rendered and "｜峰 " in rendered,
            "95598 message renders seven-day details",
        )
        check(len(rendered.encode("utf-8")) <= 2048, "95598 message fits WeCom text limit")

        print("\nALL CORE TESTS PASSED")
        print("data dir:", TMP)


if __name__ == "__main__":
    try:
        main()
    finally:
        server.shutdown()
