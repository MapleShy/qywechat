# syntax=docker/dockerfile:1
# 企微提醒台（WeCom Reminder Hub）Docker 镜像
# 多阶段构建：Node 构建前端静态资源 → Python 运行时（含 Node.js 以支持 .js 脚本）
# 数据目录：/app/data（SQLite、secret.key、素材、脚本），请挂载持久化卷

# ---------- 1) 前端构建 ----------
FROM node:22-alpine AS frontend-build
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------- 2) 运行时 ----------
FROM python:3.13-slim-bookworm AS runtime

# INSTALL_NODE=false 可跳过 Node.js 安装（仅影响 .js 脚本；.py 脚本不受影响）
ARG INSTALL_NODE=true

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HOST=0.0.0.0 \
    PORT=8765 \
    REMINDER_DATA_DIR=/app/data \
    REMINDER_OPEN_BROWSER=0

WORKDIR /app

# Node.js 22（用于工作流里的 .js 脚本；Debian 自带 node 版本过旧）
RUN if [ "$INSTALL_NODE" = "true" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
      && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
      && apt-get install -y --no-install-recommends nodejs \
      && apt-get purge -y --auto-remove curl gnupg \
      && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*; \
    fi

# 非 root 运行（uid/gid 1000；绑定宿主机目录时请 chown 1000:1000）
RUN groupadd --gid 1000 app \
 && useradd --uid 1000 --gid 1000 --home-dir /app --no-create-home --shell /usr/sbin/nologin app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY examples ./examples
COPY --from=frontend-build /build/dist ./frontend/dist

RUN mkdir -p /app/data && chown -R app:app /app/data
USER app

VOLUME ["/app/data"]
EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=3).status == 200 else 1)"]

CMD ["python", "-m", "app.main"]
