"""Local mock WeCom + third-party API server for integration tests."""
from __future__ import annotations

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse


class MockState:
    def __init__(self):
        self.lock = threading.Lock()
        self.sends: list[dict] = []
        self.uploads: list[dict] = []
        self.requests: list[dict] = []

    def reset(self):
        with self.lock:
            self.sends.clear()
            self.uploads.clear()
            self.requests.clear()


class MockHandler(BaseHTTPRequestHandler):
    state: MockState = None  # type: ignore

    def log_message(self, fmt, *args):  # silence test output
        pass

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(length) if length > 0 else b""

    def _json(self, status: int, payload: dict):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        with self.state.lock:
            self.state.requests.append({"method": "GET", "path": parsed.path, "query": query})
        if parsed.path == "/mock/a":
            route = query.get("route", ["b"])[0]
            if route == "c":
                return self._json(200, {"next": "c", "route": "c"})
            if route == "none":
                return self._json(200, {"next": "none"})
            return self._json(200, {"next": "b", "route": "b"})
        if parsed.path == "/mock/b":
            return self._json(200, {"city": "上海", "items": ["甲", "乙"], "temperature": 26, "token": "top-secret-token-123"})
        if parsed.path == "/mock/c":
            return self._json(200, {"city": "广州", "temperature": 31})
        if parsed.path == "/mock/list":
            return self._json(200, {"items": ["甲", "乙", "丙"], "total": 3})
        if parsed.path == "/mock/error":
            return self._json(500, {"error": "boom"})
        if parsed.path == "/mock/echo":
            return self._json(200, {"echo": query})
        if parsed.path == "/mock/latest-release":
            return self._json(200, {
                "tag_name": "v9.9.9",
                "name": "v9.9.9",
                "html_url": "https://github.com/MapleShy/qywechat/releases/tag/v9.9.9",
                "published_at": "2026-12-24T00:00:00Z",
            })
        return self._json(404, {"error": "not found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        raw = self._read_body()
        if parsed.path == "/cgi-bin/webhook/send":
            try:
                payload = json.loads(raw.decode("utf-8"))
            except Exception:
                payload = {"_raw": raw[:100].decode("utf-8", "replace")}
            key = query.get("key", [""])[0]
            with self.state.lock:
                self.state.sends.append({"key": key, "payload": payload, "ts": time.time()})
            if payload.get("msgtype") == "text" and "__FAIL__" in (payload.get("text") or {}).get("content", ""):
                return self._json(200, {"errcode": 40008, "errmsg": "mock failure for test"})
            return self._json(200, {"errcode": 0, "errmsg": "ok"})
        if parsed.path == "/cgi-bin/webhook/upload_media":
            key = query.get("key", [""])[0]
            upload_type = query.get("type", [""])[0]
            with self.state.lock:
                self.state.uploads.append({"key": key, "type": upload_type, "size": len(raw)})
            return self._json(200, {"errcode": 0, "errmsg": "ok", "type": upload_type, "media_id": f"mock_media_{upload_type}", "created_at": "1700000000"})
        if parsed.path == "/mock/post":
            try:
                payload = json.loads(raw.decode("utf-8"))
            except Exception:
                payload = raw.decode("utf-8", "replace")
            with self.state.lock:
                self.state.requests.append({"method": "POST", "path": parsed.path, "query": query, "body": payload, "headers": dict(self.headers)})
            return self._json(200, {"received": payload, "query": query})
        return self._json(404, {"error": "not found"})


def start_mock_server(port: int = 0) -> tuple[ThreadingHTTPServer, MockState, int]:
    state = MockState()

    class Handler(MockHandler):
        pass

    Handler.state = state
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    actual_port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, state, actual_port
