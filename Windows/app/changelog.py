"""Release notes shown in the web UI (newest first)."""
from __future__ import annotations

CHANGELOG = [
    {
        "version": "1.4.1",
        "date": "2026-12-24",
        "title": "检查更新只提示新版本",
        "changes": [
            "“检查更新”按钮现在只查询 GitHub 最新发布版本，并显示当前版本与最新版本；发现新版时提示到飞牛 Docker 的本地镜像里更新。",
            "不再依赖 Watchtower HTTP API，不自动拉取或重启容器，也不需要配置 UPDATE_TRIGGER_URL / UPDATE_TRIGGER_TOKEN。",
        ],
    },
    {
        "version": "1.4.0",
        "date": "2026-12-24",
        "title": "工作流导入导出与版本检查入口",
        "changes": [
            "工作流列表支持导出 JSON 文件、从文件或粘贴 JSON 导入；导入时保留名称、说明、启用状态和定时配置，并经过完整校验。",
            "系统设置“版本与更新记录”新增“检查更新”入口。",
        ],
    },
    {
        "version": "1.3.0",
        "date": "2026-12-24",
        "title": "版本展示与细节优化",
        "changes": [
            "侧边栏常驻显示当前版本，点击即可定位到版本更新记录。",
            "登录页显示当前版本，系统设置新增“版本与更新记录”卡片。",
            "运行环境检测增加 60 秒缓存；点击“重新检测”会强制刷新，减少重复启动 Node 探测。",
            "修正系统设置里的安全提示，使其同时适用于 Windows 和 Docker。",
        ],
    },
    {
        "version": "1.2.1",
        "date": "2026-12-24",
        "title": "4 小时延时与 Docker 自动更新",
        "changes": [
            "延时节点单次上限从 300 秒提升到 14400 秒（4 小时），前后端与文档同步。",
            "新增 docker-compose.auto.yml：使用 GHCR 公开镜像 + Watchtower 自动更新。",
            "自动更新模板默认使用国内 GHCR 镜像源 ghcr.nju.edu.cn。",
        ],
    },
    {
        "version": "1.2.0",
        "date": "2026-12-23",
        "title": "脚本上传上限与参数测试",
        "changes": [
            "系统设置可以调整脚本库上传上限（默认 512KB）。",
            "脚本库在线测试支持逐个添加参数，直接查看 JSON 参数、输出和错误。",
        ],
    },
    {
        "version": "1.1.0",
        "date": "2026-12-22",
        "title": "脚本库在线测试",
        "changes": [
            "脚本库支持上传/保存后直接在线测试，展示 stdout、stderr、退出码和耗时。",
        ],
    },
    {
        "version": "1.0.0",
        "date": "2026-12-21",
        "title": "首个版本",
        "changes": [
            "消息工坊、即时消息、工作流、群机器人、脚本库、密钥库、运行日志和定时调度。",
            "支持 Docker 与 Windows 两种部署方式。",
        ],
    },
]
