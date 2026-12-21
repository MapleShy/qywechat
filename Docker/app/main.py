"""FastAPI application entry point for 企微提醒台 (WeCom Reminder Hub)."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse

from . import config
from .db import init_db
from .routers import auth, instant, logs, media, packs, robots, scripts, system, workflows
from .scheduler import scheduler_loop, startup_recovery
from .security import bootstrap_admin_from_env


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    bootstrap_admin_from_env()
    startup_recovery()
    task = asyncio.create_task(scheduler_loop(), name="rb-scheduler")
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except (asyncio.CancelledError, Exception):
            pass


app = FastAPI(
    title=config.APP_NAME,
    version=config.APP_VERSION,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob: http: https:; connect-src 'self'; font-src 'self' data:; "
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    )
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


app.include_router(auth.router)
app.include_router(robots.router)
app.include_router(media.router)
app.include_router(packs.router)
app.include_router(instant.router)
app.include_router(scripts.router)
app.include_router(workflows.router)
app.include_router(logs.router)
app.include_router(system.router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "app": config.APP_NAME, "version": config.APP_VERSION}


@app.get("/{full_path:path}", include_in_schema=False)
async def spa_fallback(full_path: str):
    if full_path.startswith("api/") or full_path == "api":
        raise HTTPException(status_code=404, detail="接口不存在")
    base = config.FRONTEND_DIST.resolve()
    index = base / "index.html"
    if full_path:
        candidate = (base / full_path).resolve()
        try:
            inside = candidate == base or base in candidate.parents
        except Exception:
            inside = False
        if inside and candidate.is_file():
            headers = {"Cache-Control": "public, max-age=31536000, immutable"} if full_path.startswith("assets/") else None
            return FileResponse(candidate, headers=headers)
        if full_path.startswith("assets/") or "." in full_path.rsplit("/", 1)[-1]:
            raise HTTPException(status_code=404, detail="文件不存在")
    if index.is_file():
        return FileResponse(index, media_type="text/html", headers={"Cache-Control": "no-cache"})
    return JSONResponse(
        status_code=503,
        content={"message": "前端尚未构建。请在 frontend 目录执行 npm install && npm run build，然后刷新页面。"},
    )


def _open_browser_when_ready(base_url: str) -> None:
    """Background helper for the Windows start.bat: open the UI once /api/health answers."""
    import threading
    import time
    import urllib.request
    import webbrowser

    def worker() -> None:
        for _ in range(80):
            try:
                with urllib.request.urlopen(base_url + "api/health", timeout=1) as resp:
                    if resp.status == 200:
                        webbrowser.open(base_url)
                        return
            except Exception:
                time.sleep(0.25)

    threading.Thread(target=worker, daemon=True, name="open-browser").start()


if __name__ == "__main__":
    host, port = config.HOST, config.PORT
    if config.OPEN_BROWSER:
        display_host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
        _open_browser_when_ready(f"http://{display_host}:{port}/")
    uvicorn.run(app, host=host, port=port, log_level="info")
