# Windows 版使用说明

本目录是一份完整的 Windows 版源码：`app/` 后端、`frontend/` 前端源码、`examples/` 示例脚本、`tests/` 后端测试与浏览器冒烟脚本，以及 `start.bat` / `start-dev.bat`。

## 快速开始

- **推荐（不需要装 Node.js）**：从 GitHub Releases 下载 `wecom-reminder-hub-windows.zip`，解压到任意目录（已带构建好的 `frontend\dist`），双击 `start.bat`。
- **从仓库源码启动**：进入本 `Windows\` 目录（或克隆仓库后进入 `Windows` 文件夹），双击 `start.bat`。首次运行会创建 `.venv` 并安装 Python 依赖；因为 `frontend\dist` 未构建，还需要本机有 Node.js 18+ 来执行一次 `npm run build`。

## 环境要求

- Windows 10 / 11（64 位）
- Python 3.10 及以上（已在 3.13 测试），安装时勾选 **Add python.exe to PATH**
- 运行工作流里的 `.js` 脚本时需要 Node.js 18+（推荐 20/22）；`.py` 脚本不需要
- 仅首次构建前端（或修改前端代码后重新 `npm run build`）需要 Node.js 18+ 与 npm

## 启动后

- 服务地址默认 **http://127.0.0.1:8765/**，`start.bat` 就绪后会自动打开默认浏览器；窗口保持打开即运行中，按 `Ctrl+C` 或关闭窗口停止。
- 首次访问按页面提示创建管理员（用户名 + 至少 8 位密码），数据保存在本目录的 `data\`（SQLite、`secret.key`、素材、脚本）。
- 可选环境变量：`PORT`（默认 8765）、`HOST`（默认 127.0.0.1，仅本机）、`REMINDER_DATA_DIR`、`REMINDER_OPEN_BROWSER=0`（不自动开浏览器）、`ADMIN_USERNAME` / `ADMIN_PASSWORD`（仅首次创建管理员）。
- 开发模式：先运行过一次 `start.bat` 后，可执行 `start-dev.bat`（后端热重载 :8765 + Vite 热更新 http://localhost:5173）。
- 仓库里 `Windows\` 与 `Docker\` 是两份独立源码；只改 Windows 版时不需要动 `Docker\`，反之亦然（也可以两边同步同样修改）。

## 测试

```bat
cd Windows
.venv\Scripts\python.exe tests\test_core.py
.venv\Scripts\python.exe tests\test_advanced.py
```

浏览器冒烟脚本（`tests\ui_smoke.mjs` 等）需要先启动服务与无头 Chrome 远程调试端口，见脚本头部注释。

## 更多说明

功能总览、消息工坊、工作流节点、脚本约定、定时调度、安全与常见问题见仓库根目录 [`README.md`](../README.md)。
