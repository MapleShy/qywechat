# Docker 版使用说明（NAS / Linux）

本目录是一份完整的 Docker 版源码：`app/` 后端、`frontend/` 前端、`examples/` 示例脚本、`tests/` 测试，以及 `Dockerfile` / `docker-compose.yml` / `.env.example`。

> 镜像特点：多阶段构建（Node 22 构建前端 → Python 3.13-slim 运行时）；容器内同时安装 Node.js 22 以支持 `.js` 脚本；非 root 运行（uid/gid 1000）；数据全部落在 `/app/data`。

## 1. 用 docker compose 启动（推荐）

需要 Docker Engine 20.10+ 与 Docker Compose v2（`docker compose version` 可用）。**在本目录（仓库的 `Docker/` 文件夹）** 执行：

```bash
# 在仓库的 Docker/ 目录
cp .env.example .env        # 可选：按需修改端口、管理员账号、时区
docker compose up -d --build
docker compose logs -f      # 查看启动日志，Ctrl+C 退出日志查看（不影响运行）
```

启动后访问 `http://<NAS的IP>:8765/`。首次访问会要求创建管理员账号（如果你在 `.env` 里填了 `ADMIN_USERNAME` + `ADMIN_PASSWORD`，首次启动会自动创建）。

停止 / 重启 / 更新：

```bash
docker compose stop          # 停止（数据保留）
docker compose restart       # 重启
docker compose down          # 删除容器（命名卷数据保留）
git pull && docker compose up -d --build   # 拉新代码后重新构建并启动
```

## 2. 不用 compose：直接 docker run

```bash
docker build -t wecom-reminder-hub:latest .
docker run -d --name wecom-reminder-hub \
  --restart unless-stopped \
  -p 8765:8765 \
  -e TZ=Asia/Shanghai \
  -v wecom-reminder-hub-data:/app/data \
  wecom-reminder-hub:latest
```

## 3. 使用 GitHub Actions 发布的镜像（GHCR）

仓库推送 `main` 分支或 `v*` 标签后，`.github/workflows/docker-publish.yml` 会构建 `linux/amd64` 与 `linux/arm64` 镜像并推到：

```
ghcr.io/<github用户名或组织>/<仓库名（小写）>:latest
ghcr.io/<github用户名或组织>/<仓库名（小写）>:v1.0.0   # 打标签时
```

首次从 GHCR 拉取前，请到仓库的 **Packages** 页面把该包的可见性改为 Public，或先登录：

```bash
echo <GitHub Personal Access Token，带 read:packages> | docker login ghcr.io -u <用户名> --password-stdin
docker pull ghcr.io/<owner>/<repo>:latest
```

把 `docker-compose.yml` 里的 `image:` 改成上面的 GHCR 地址，并去掉 `build:` 段（或执行 `docker compose pull && docker compose up -d`）。

### 3.1 同步发布到 Docker Hub（飞牛 fnOS 等 NAS 面板的「有新版本」提示）

飞牛 fnOS 的 Docker 镜像更新检测只查 **Docker Hub** 上的 `:latest` 标签，不会检测 GHCR。`docker-publish.yml` 额外带了一个 `publish-dockerhub` 任务，把同一个镜像同步推到 Docker Hub，配置后即可在 NAS 面板看到「有新版本」提示：

1. 在 [Docker Hub](https://hub.docker.com/) 注册/登录，点 **Create repository** 创建公开仓库（名称与 GitHub 仓库同名，如 `qywechat`，Visibility 选 **Public**）。
2. Docker Hub → 右上角头像 → **Account settings → Security → New Access Token**，权限选 **Read & Write**，复制生成的 token。
3. 到 GitHub 仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加两个 Secret：
   - `DOCKERHUB_USERNAME`：Docker Hub 用户名；
   - `DOCKERHUB_TOKEN`：上一步的 Access Token。
4. 到 GitHub 仓库 **Actions → Docker image → Run workflow**（选 `main` 分支）手动运行一次，或直接推送一次 `main`。之后每次推送 `main` / `v*` 标签都会同步更新 Docker Hub 的 `:latest` 和版本号标签。
5. 在 NAS 上把 compose 的 `image:` 换成 `docker.io/<Docker Hub 用户名>/qywechat:latest`（`docker.io/` 前缀可省略），重新拉取镜像并重建容器。之后镜像更新时，飞牛 Docker 容器/镜像页就会显示「有新版本」。

> 未配置上述两个 Secret 时，`publish-dockerhub` 任务会直接跳过，不影响 GHCR 发布。

### 3.2 自动更新（飞牛 fnOS / Docker Compose + Watchtower）

推荐不想手动拉镜像的 fnOS 部署方式：使用 `docker-compose.auto.yml`。它直接运行 GitHub Actions 发布到 GHCR 的公开镜像，默认使用国内可访问的南京大学 GHCR 镜像源 `ghcr.nju.edu.cn/mapleshy/qywechat:latest`（digest 与官方 `ghcr.io` 一致），并带一个 Watchtower 服务（镜像同样走国内源 `ghcr.nju.edu.cn/nicholas-fedor/watchtower:latest`），默认每小时检查一次新镜像；发现有更新就自动拉取并重建 reminder-hub 容器。应用“系统设置 → 版本与更新记录”里的 **检测更新** 按钮会调用 Watchtower 的内部 HTTP API，立即检查并在有新镜像时自动更新。数据卷仍使用原来的 `wecom-reminder-hub-data`，数据库、密钥和脚本不会丢。

在飞牛上进入本项目 `Docker/` 目录（或者把这两个文件放到你的 compose 项目目录）：

```bash
cp .env.example .env          # 已有 .env 就保留原来的
docker compose -f docker-compose.auto.yml up -d
```

注意这里**不要加 `--build`**：自动更新版运行的是 GHCR 里由 GitHub Actions 构建好的镜像，不是本地源码。之后每次向 `main` 推送（或手动触发 **Actions → Docker image**），CI 成功后 `:latest` 更新，Watchtower 会在下一次轮询时自动更新。

Watchtower 只更新带 `com.centurylinklabs.watchtower.enable=true` 标签的容器；本 compose 只给 reminder-hub 加了该标签，因此不会动 NAS 上的其他容器。

常用运维命令：

```bash
# 查看 Watchtower 是否发现并更新了镜像
docker compose -f docker-compose.auto.yml logs -f watchtower

# 立即手动检查并更新（不必等下一次轮询）
docker compose -f docker-compose.auto.yml pull reminder-hub
docker compose -f docker-compose.auto.yml up -d

# 查看当前实际使用的镜像与版本
docker inspect --format '{{.Config.Image}} {{.Image}}' wecom-reminder-hub
```

可调项（写在同目录 `.env`）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `REMINDER_IMAGE` | `ghcr.nju.edu.cn/mapleshy/qywechat:latest` | 要自动跟踪的镜像；也可换成官方 GHCR 或 Docker Hub 地址 |
| `WATCHTOWER_POLL_INTERVAL` | `3600` | 检查间隔（秒），例如改成 `600` 为每 10 分钟检查一次 |
| `WATCHTOWER_HTTP_API_TOKEN` | `qywechat-internal-update` | 应用“检测更新”按钮与 Watchtower HTTP API 共用的内部令牌；建议改成随机字符串 |
| `DOCKER_SOCK` | `/var/run/docker.sock` | Docker socket 路径；fnOS 通常默认即可 |

说明：

- GHCR 的 `qywechat` 镜像当前是 Public，国内源 `ghcr.nju.edu.cn` 可直接匿名拉取；如果以后改成私有包，需要先给 Docker/Watchtower 配置 GHCR 登录，或继续使用下面的 Docker Hub 同步方案。
- Watchtower 使用维护中的社区分支镜像 `nickfedor/watchtower`（原 `containrrr/watchtower` 已停止维护）。
- 自动更新 Compose 会给 Watchtower 开启仅内部网络可达的 HTTP API（不映射到宿主机端口）；应用通过 `http://watchtower:8080` 和同一 `WATCHTOWER_HTTP_API_TOKEN` 触发立即检测。请保持两个服务在同一个 Compose 项目中。
- 自动更新会短暂停止并重建 reminder-hub 容器；`stop_grace_period: 30s` 给应用正常关闭留时间。正在运行的 workflow/延时流程如果刚好跨过更新，会被中断（这是容器重建的正常代价）。
- 从旧的手动 compose 切换时只需保留原数据卷：两个 compose 都使用命名卷 `wecom-reminder-hub-data`。切换前建议按第 4 节备份一次。
- 若 fnOS 使用 Docker Compose 页面编辑而不是命令行，把 `docker-compose.auto.yml` 的内容贴进一个新的 Compose 项目，环境变量沿用原来的 `.env` 即可；旧的 `docker-compose.yml` 不要和自动更新版同时启动（会争用同一个容器名/端口）。

## 4. 数据持久化与备份

- compose 默认使用**命名卷** `wecom-reminder-hub-data`，挂载到容器 `/app/data`：
  - `reminder.db`（SQLite 数据库，WAL 模式）
  - `secret.key`（Fernet 加密密钥；**丢失后已保存的 Webhook 和密钥无法解密**）
  - `media/`（图片 / 文件 / 语音素材）、`scripts/`（脚本文件）、`tmp/`
- 备份（容器运行中也可执行，会停容器以保证一致性）：

```bash
docker stop wecom-reminder-hub
docker run --rm -v wecom-reminder-hub-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/reminder-data-$(date +%F).tar.gz -C /data .
docker start wecom-reminder-hub
```

- 恢复：把归档解压回卷（`tar xzf reminder-data-YYYY-MM-DD.tar.gz -C /data`），再启动容器。
- 想直接挂宿主机目录（方便用 NAS 文件管理器备份）：把 `docker-compose.yml` 里的

  ```yaml
  volumes:
    - ./data:/app/data
  ```

  改好并创建目录后，先把目录归属改成容器用户：

  ```bash
  mkdir -p data && sudo chown -R 1000:1000 data
  ```

  否则容器用户（uid 1000）无法写 SQLite 会启动失败。Docker Desktop（Windows/macOS）的绑定挂载一般不需要 chown。
- 在 `Docker/` 目录下直接跑本目录的测试：`python tests/test_core.py`、`python tests/test_advanced.py`（见仓库根目录 README 第 11 节）。

## 5. 环境变量（compose / docker run）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `APP_PORT`（仅 compose） | `8765` | 宿主机映射端口 |
| `TZ` | `Asia/Shanghai` | 容器系统时区；Cron 调度另有节点/触发器自己的时区设置 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 空 | 仅首次初始化管理员；已有管理员不会被覆盖；密码至少 6 位（建议 8 位以上） |
| `INSTALL_NODE`（构建参数） | `true` | 设为 `false` 不安装 Node.js 22，镜像更小，但 `.js` 脚本不可用（`.py` 不受影响） |
| `REMINDER_DATA_DIR` | `/app/data`（镜像内已设） | 数据目录，一般不要改 |
| `HOST` / `PORT` | `0.0.0.0` / `8765`（镜像内已设） | 容器内监听地址与端口；改容器端口需同步改 compose 端口映射与健康检查 |

## 6. 安全建议

- 容器默认监听 `0.0.0.0:8765` 便于局域网访问，**不要直接暴露到公网**。
- 远程访问建议放在反向代理后并启用 HTTPS（Nginx / Caddy / 群晖反向代理），并配置防火墙 / VPN；例如 Caddy：

  ```caddyfile
  reminder.example.com {
      reverse_proxy 127.0.0.1:8765
  }
  ```

  如果反代和容器都在同一台 NAS，可把端口映射改为 `127.0.0.1:8765:8765`，只让反代访问。
- 管理员密码请设强密码；`.env` 不要提交到 Git（`.gitignore` 已排除）。
- Webhook 地址、密钥库在数据库里是 Fernet 加密的；但 `data/secret.key` 与 `data/` 整体视为敏感数据，不要公开。

## 7. 在容器里运行脚本

- `.py` 脚本使用镜像内置的 Python 3.13（与服务同一虚拟环境解释器）。
- `.js` 脚本使用镜像内安装的 Node.js 22（`INSTALL_NODE=true` 时）；可在「系统设置 → 运行环境」点「重新检测」确认。
- 脚本、上传素材、数据库都在 `/app/data` 卷里，重建/升级镜像不会丢。

## 8. 常见问题

**建镜像时卡在 `deb.nodesource.com` / 安装 Node.js 失败？**
在 `.env` 里设 `INSTALL_NODE=false` 后重新 `docker compose up -d --build`；这样 `.py` 脚本照常可用，只需要 `.js` 脚本时再用官方 Node 22 基础镜像或自备镜像层补回。

**ARM 设备（群晖 / 树莓派 / Apple Silicon）能跑吗？**
可以。本地构建会自动按当前机器架构构建；GHCR 镜像同时提供 `linux/amd64` 与 `linux/arm64`。

**容器一直 unhealthy？**
执行 `docker logs wecom-reminder-hub` 看错误。常见是卷权限（绑定宿主机目录未 chown 1000:1000）或端口冲突。

**忘记管理员密码？**
先停容器，按仓库根目录 `README.md`「忘记管理员密码」的方式重置 `reminder.db` 的 settings 三行后启动即可，或者删除数据卷重新初始化（会丢失所有机器人/工作流数据，谨慎）。
