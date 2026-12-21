# 贡献指南

感谢愿意改进「企微提醒台」！提 Issue 或 PR 前请先看下面几点。

## 本地开发

环境要求：Python 3.10+（开发/测试使用 3.13）、Node.js 20+（构建前端与运行 `.js` 脚本）。

仓库里 `Windows/` 与 `Docker/` 是两份独立完整的源码副本，先进入要改的版本文件夹（以 `Windows/` 为例，Docker 版把路径换成 `Docker/` 即可）：

```bash
cd Windows

# 1) 后端依赖
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt      # Windows
# source .venv/bin/activate && pip install -r requirements.txt  # Linux / macOS

# 2) 前端依赖
cd frontend && npm ci && cd ..

# 3) 开发模式（Windows）
start-dev.bat          # 后端 :8765 热重载 + Vite :5173（代理 /api 到 8765）
# 或手动：
# .venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8765 --reload
# cd frontend && npm run dev
```

Windows 单进程模式（与线上一致）：构建前端后在 `Windows\` 目录运行 `.venv\Scripts\python -m app.main` 或双击 `start.bat`。
Docker 版改动后用 `cd Docker && docker compose up -d --build` 验证；第一次启动前不存在的 `data/` 会自动创建；**不要**把 `data/`、`.env`、`secret.key` 提交进仓库。

## 测试

```bat
cd Windows
.venv\Scripts\python tests\test_core.py        # 后端核心：认证、机器人、8 类消息、分支工作流
.venv\Scripts\python tests\test_advanced.py    # 脚本、密钥脱敏、循环、调度、内联消息、类型转换等
```

`Docker/tests/` 有同样一份测试，CI 会分别对 `Windows/` 与 `Docker/` 运行。测试使用各自目录下的本地 mock 上游（`tests/mock_upstream.py`），不会访问真实企业微信。修改引擎 / 模板 / 脚本运行时，请补对应断言，并同步到另一个版本文件夹。浏览器端冒烟脚本见 `README.md` 第 11 节（需要本机 Chrome + 远程调试端口）。

## 提交规范

- 一个 PR 聚焦一件事，说明动机与行为变化，必要时附截图或运行日志（先脱敏）；
- 后端改动请保持现有中文错误提示风格；涉及新配置项时同步更新根目录 `README.md`、对应版本的 `README.md`、`Docker/.env.example` / `Docker/docker-compose.yml`；
- 前端改动后请在 `Windows/frontend` 与 `Docker/frontend` 分别执行 `npm run build` 确认构建通过（`frontend/dist` 不入库，由启动脚本/CI/镜像构建生成）；
- 如果改的是公共功能，请把 `Windows/` 与 `Docker/` 中的 `app/`、`frontend/`、`examples/`、`tests/` 同步修改，避免两个版本功能不一致；
- 提交信息建议使用 `fix:` / `feat:` / `docs:` / `chore:` 前缀。

## 分支与发布（维护者）

- `main` 保持可运行；PR 通过 CI（后端测试 + 前端构建 + Docker 冒烟）后合并；
- 发布：`git tag v1.0.0 && git push origin v1.0.0`，会自动创建 GitHub Release（Windows 便携 zip）、构建多架构镜像并推送到 GHCR。
