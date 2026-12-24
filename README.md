# 企微提醒台（WeCom Reminder Hub）

在本地 / NAS 上自建的企业微信群机器人提醒服务：可视化组合消息、定时调度、调用第三方接口并按返回内容分支、运行 Python / Node.js 脚本、拖拽式工作流画布，把想要的内容按想要的时间推到企业微信群。

同一套代码提供两个版本，按使用场景选择一个：

| 版本 | 适合场景 | 获取 / 启动方式 |
| --- | --- | --- |
| **Docker 版** | NAS、Linux 服务器（推荐长期运行；amd64 / arm64 多架构镜像） | 进入 [`Docker/`](Docker/) 执行 `docker compose up -d --build`，或拉取 GHCR 镜像 / Release |
| **Windows 版** | Windows 10/11 本机测试或日常使用 | 下载 Release 里的 `wecom-reminder-hub-windows.zip` 解压双击 `start.bat`，或进入 [`Windows/`](Windows/) 双击 `start.bat` |

> 两个版本各自放在独立文件夹里（`Docker/` 与 `Windows/`），**每个文件夹都是可直接运行的完整源码**（后端、前端、示例脚本、测试都在内），互不影响。仓库根目录只放公共文档与 GitHub 配置。

---

## 1. 功能总览

| 模块 | 能做什么 |
| --- | --- |
| 消息工坊 | 组合 8 类企业微信原生消息（文本、Markdown、Markdown V2、图片、图文、文件、语音、模板卡片），保存为可复用「消息包」；支持变量、Markdown 摘要预览、多群手动发送、一键设为定时 |
| 即时消息 | 不保存草稿：任选 8 类消息之一，编辑内容、勾选目标群后立即发送；切换类型会保留各类型已填内容，刷新页面即清空；发送记录进入「运行日志 → 推送记录」（来源：即时消息） |
| 工作流 | 拖拽画布编排：触发器（手动 / 定时）→ HTTP 接口 → 条件判断 / 多分支 / 循环 → 脚本 → 变量 / 模板拼接 → 发送消息 → 延时；支持自定义变量、单节点测试、校验拦截与逐步运行轨迹 |
| 群机器人 | 管理企业内部群的「消息推送」Webhook，加密存储、页面只显示掩码，支持发送测试消息 |
| 脚本库 | 上传并在线编辑 `.py` / `.js` 脚本，上传或保存后在脚本库添加参数就能直接测试（单文件大小上限可在系统设置中调整，默认 512KB）；在工作流里定时或按接口返回执行，stdin JSON → stdout JSON |
| 密钥库 | 加密保存第三方 Token / 密码，用 `{{ secrets.NAME }}` 引用，日志自动脱敏 |
| 运行日志 | 工作流运行轨迹（每步输入/输出/耗时/错误）与消息推送明细（请求/响应），保留 7 天自动清理 |
| 版本与更新 | 侧边栏常驻显示当前版本，登录页显示版本号；系统设置可查看当前版本和版本更新记录，并可点击“检查更新”查看是否有新版本（只提示，不自动更新） |
| 定时调度 | 精确到分钟的自定义 Cron + 时区，可预览未来 5 次执行时间；同一工作流不并发，错过不补跑 |

---

## 2. 快速开始

### 2.1 Docker 版（NAS / Linux，推荐）

需要 Docker Engine 20.10+ 与 Docker Compose v2。进入仓库的 **`Docker/`** 文件夹执行：

```bash
cd Docker
cp .env.example .env          # 可选：按需修改端口、管理员账号、时区
docker compose up -d --build
```

- 打开 `http://<NAS或服务器IP>:8765/`；首次访问创建管理员账号，或在 `.env` 里填 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 让首次启动自动创建（已有管理员不会被覆盖）。
- 数据持久化在命名卷 `wecom-reminder-hub-data`（容器内 `/app/data`），重建容器 / 升级镜像不丢数据；容器以非 root 用户（uid 1000）运行。
- 镜像内同时带 Python 3.13 与 Node.js 22，`.py` / `.js` 脚本都能跑；`.env` 里 `INSTALL_NODE=false` 可跳过安装 Node。
- 推送 `main` 分支或 `v*` 标签后，GitHub Actions 会构建 `linux/amd64` + `linux/arm64` 镜像并发布到 GHCR：`ghcr.io/<owner>/<repo>:latest`，可直接 `docker pull` 后配合 compose 使用。配置 `DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` 两个 Secrets 后，同一镜像也会同步推到 Docker Hub（`docker.io/<用户名>/<仓库名>:latest`），飞牛 fnOS 等 NAS 面板只对 Docker Hub 的 `:latest` 提示「有新版本」，详见 `Docker/README.md` 3.1 节。
- **fnOS 镜像更新**：推荐用 Docker Hub 上的 `:latest` 镜像，让飞牛 Docker 在本地镜像页提示「有新版本」；仓库也保留了可选的 `Docker/docker-compose.auto.yml`（额外 Watchtower 容器，会自动拉取和重建）。详见 **[Docker/README.md](Docker/README.md)** 3.1 / 3.2 节。
- 端口修改、绑定宿主机目录、备份恢复、反向代理 HTTPS、纯 `docker run` 用法等详见 **[Docker/README.md](Docker/README.md)**。

### 2.2 Windows 版

**方式 A（推荐）**：到 GitHub Releases 下载 `wecom-reminder-hub-windows.zip`，解压到任意目录（内含已构建的前端 `frontend\dist` 和 `start.bat`），双击 `start.bat`。

**方式 B**：克隆源码仓库后，进入 **`Windows/`** 文件夹双击 `start.bat`（首次会构建前端，需要 Node.js）。

- 环境要求：Windows 10 / 11（64 位）；Python 3.10 及以上（已在 3.13 测试，安装时勾选 **Add python.exe to PATH**）。
- `.py` 脚本直接可用；运行 `.js` 脚本需要安装 Node.js 18+（推荐 20/22）。仅使用 Release zip 时不需要 Node.js；从源码启动且 `frontend\dist` 缺失时需要 Node.js 构建前端。
- 启动流程：`start.bat` 首次运行自动创建 `.venv` 并 `pip install -r requirements.txt`（需联网，可配 pip 镜像）→ 启动单进程服务 → 等待健康检查通过后自动打开 **http://127.0.0.1:8765/**；首次打开按页面提示创建管理员（用户名 + 至少 8 位密码，仅保存在 `Windows\data\`）。窗口保持打开即运行中，按 `Ctrl+C` 或关闭窗口停止。
- 不想自动打开浏览器：在 `Windows\` 目录命令行执行 `.venv\Scripts\python.exe -m app.main` 即可。
- Windows 版详细说明见 **[Windows/README.md](Windows/README.md)**。

### 2.3 可选环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8765` | 监听端口（Docker 容器内固定 8765，宿主机端口在 `.env` 用 `APP_PORT` 修改） |
| `HOST` | `127.0.0.1` | 监听地址。Windows 版默认只允许本机访问，改成 `0.0.0.0` 会暴露给局域网，请评估并设置强密码；Docker 镜像内已设为 `0.0.0.0` |
| `REMINDER_DATA_DIR` | 项目下 `data\`（Docker 为 `/app/data`） | 数据目录（数据库、加密密钥、上传素材、脚本） |
| `REMINDER_OPEN_BROWSER` | 未设置 | 设为 `1` 时启动就绪后自动打开浏览器（`start.bat` 已设置；Docker 镜像设为 `0`） |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 未设置 | 仅用于首次引导创建管理员（不覆盖已有账号），`ADMIN_PASSWORD` 至少 6 位；正常使用建议在页面上创建 |
| `WECOM_BASE_URL` | `https://qyapi.weixin.qq.com` | 企业微信接口地址，仅集成测试指向 mock 时使用 |
| `TZ`（Docker） | `Asia/Shanghai` | 容器系统时区（影响日志时间显示；Cron 调度另有自己的时区设置） |

---

## 3. 四步跑通第一条推送

1. **添加群机器人**：在企业微信内部群聊右上角「…」→ **消息推送**（旧版叫群机器人）→ 添加 → 复制 Webhook 地址；回到「群机器人」页面添加并点「发送测试」，群里收到消息即通道可用。
2. **消息工坊做消息包**：新建消息包 → 添加变量（可选）→ 按下单/上移/下移排列多条不同类型的消息 → 保存。
3. **工作流编排**：新建工作流 → 从左侧节点库点击或拖入节点 → 从节点右侧出口圆点拖线到目标节点左侧入口 → 点击节点在右侧面板配置 → 保存。
4. **运行与观察**：点右上角「运行」（可填触发器输入），右侧抽屉实时显示每个节点状态、输入输出与耗时；或在「运行日志」查看历史。

---

## 4. 消息工坊

- **一份消息包 = 多条消息按顺序发送**。企业微信群机器人一条 `POST` 只能带一个 `msgtype`，所以组合包会按顺序逐条调用 Webhook（每条都会计入 20 条/分钟限流）。
- **变量**：在任意消息内容里写 `{{ 变量名 }}`。手动发送时填写（留空用默认值，必填为空会拦截）；工作流里可由上游输出注入。
- **Markdown 摘要**：把当前消息包渲染成一段 Markdown 供**预览与复制**，**不会自动发送**，因为它无法承载图片、文件、语音、模板卡片等原生类型。
- **手动发送**：选择目标群机器人（可多选）→ 填写变量 → 发送，结果区逐群逐条显示成功/失败与错误原因，详细请求/响应见「运行日志 → 消息推送记录」。
- **设为定时**：为当前已保存的消息包生成 `触发器(定时) → 发送消息` 的工作流并打开画布继续编辑；消息包变量会映射为触发器输入（默认值取自变量默认值，必填变量必须有默认值）。

### 4.1 支持的消息类型与限制（按企业微信「消息推送」文档）

| 类型 | 关键限制 / 说明 |
| --- | --- |
| 文本 `text` | ≤ 2048 字节；`mentioned_list`（userid，`@all`）与 `mentioned_mobile_list`（手机号）；正文可用 `<@userid>` |
| Markdown `markdown` | ≤ 4096 字节；支持 1–6 级标题、加粗、链接、行内代码、引用、3 种内置颜色 `info`/`comment`/`warning` 与 `<@userid>` |
| Markdown V2 `markdown_v2` | ≤ 4096 字节；支持表格、代码块、图片 URL 等，但不支持 @ 与字体颜色，旧客户端显示为纯文本 |
| 图片 `image` | JPG / PNG，≤ 2MB；发送时转 base64 + md5 |
| 图文 `news` | 1–8 篇文章，标题 ≤ 128 字节、描述 ≤ 512 字节、`url` 必填且为 http/https，`picurl` 可选 |
| 文件 `file` | 5 字节–20MB；发送前先调 `upload_media` 换取 `media_id` |
| 语音 `voice` | 仅 AMR 格式，≤ 2MB、播放 ≤ 60 秒；同样通过 `upload_media` 上传 |
| 模板卡片 `template_card` | 群机器人仅支持 `text_notice` / `news_notice`；必须填 `card_action`；`news_notice` 还需 `card_image.url`（`aspect_ratio` 1.3–2.25）。`button_interaction` 等交互卡片需要回调地址，群机器人不支持 |

其他硬限制：每个机器人 **20 条/分钟**（超出会在服务内排队等待，不会直接丢弃）；`upload_media` 得到的 `media_id` 3 天内有效（本服务每次发送时重新上传，无需关心）。

### 4.2 即时消息（不保存）

左侧「即时消息」页面用于随手发一条消息：

- 顶部选 8 种消息类型之一，编辑区按该类型的表单填写；切到别的类型再切回来，已填内容仍在（仅保存在浏览器内存里）。
- 内容**按字面发送**，不会解析 `{{ 变量 }}`，也没有变量填写区。
- 右侧勾选一个或多个已启用的群机器人，点「发送到 N 个群」立即发送（接口：`POST /api/instant/send`，`{type, config, robot_ids}`）。
- 不创建消息包、不写 `message_packs`；只写推送记录（`source=instant`，消息包列显示「即时消息」）。刷新或关闭页面后内容清空。
- 图片 / 文件 / 语音仍会先上传到 `data/media/` 素材库（这是企微发送前换取 `media_id` 的必要步骤），可在发送前预览。

---

## 5. 工作流

### 5.1 画布操作

- 左侧**节点库**：点击把节点加到画布中央，或直接拖到目标位置。
- 拖动节点调整布局；从节点**右侧出口圆点**拖线到目标节点**左侧入口圆点**。
- 每个出口只能连一条线；重新从同一出口拉线会替换原来的连线；按 `Delete` / `Backspace` 删除选中节点或选中连线。
- 触发器是流程入口：全流程**有且仅有 1 个**，不能删除，也不能被连线指向。
- 右侧属性面板：修改名称、变量别名、节点配置；底部有「单节点测试」与「删除节点」。
- 保存时服务端做完整校验（别名唯一、出口合法、无环、无不可达节点、配置字段合法等），不通过会在画布右上角列出每一条原因。

### 5.2 节点类型

| 节点 | 作用 | 出口 | 输出（用 `nodes.别名.output...` 引用） |
| --- | --- | --- | --- |
| 触发器 `trigger` | 手动运行输入 + 定时计划（Cron / 时区） | 下一步 | 无（输入用 `{{ trigger.xxx }}`） |
| HTTP 请求 `http` | 调第三方接口；支持方法、URL、Query、Header、Bearer/Basic 认证、JSON/原始请求体、超时、失败是否中止 | 下一步 | `status_code` `ok` `headers` `body`（JSON 自动解析）`elapsed_ms` |
| 运行脚本 `script` | 以 JSON 参数经 stdin 调用 `.py` / `.js` | 下一步 | 脚本 stdout 解析出的 JSON |
| 条件判断 `condition` | 多条规则按 AND / OR 组合 | `true`（是）/ `false`（否） | `result`、`trace` |
| 多分支 `switch` | 最多 8 个分支按顺序匹配，都不中走「否则」 | `case_0…` / `else` | `handle`、`matched_name`、`trace` |
| 循环开始 `loop_start` | ForEach 遍历数组，或固定次数（可设起始值/步长，计数器自动递增，无需手写自增节点） | `body`（循环体）/ `done`（完成） | 结束后 `results`（收集数组）、`count`、`iterations` |
| 循环结束 `loop_end` | 循环体末端；每轮可收集一个表达式，并回到循环开始 | 无 | — |
| 设置变量 `set_var` | 把模板结果存到 `vars` | 下一步 | `name`、`value` |
| 拼接文本 `template` | 把变量、接口返回、循环元素拼成文字 | 下一步 | `text` |
| 发送消息 `send_message` | 两种来源：**引用消息包**（绑定消息包变量）或**直接编辑单条消息**（在节点面板里选 8 类之一直接写内容，支持 `{{ }}` 模板，不用建消息包，推送记录记为「流程内消息」） | 下一步 | `ok` `sent` `failed` `results` |
| 延时 `delay` | 等待 0–14400 秒（4 小时） | 下一步 | `slept_seconds` |

**条件操作符**：等于、不等于、包含、不包含、大于、大于等于、小于、小于等于、在列表中、不在列表中、为空、不为空、存在、不存在、为真、为假。左/右值写模板表达式，数字、布尔、数组等会自动按字面量解析后比较。

### 5.3 变量与引用速查

| 写法 | 含义 |
| --- | --- |
| `{{ trigger.xxx }}` / `{{ inputs.xxx }}` | 触发器输入（手动运行填写，定时触发用默认值） |
| `{{ vars.xxx }}` | 「设置变量」节点保存的值 |
| `{{ nodes.别名.output... }}` | 上游节点输出，如 `{{ nodes.http_1.output.body.temp }}` |
| `{{ secrets.XXX }}` | 密钥库中的值（日志自动脱敏） |
| `{{ item }}` / `{{ index }}` | 循环体当前元素 / 序号（可在循环开始节点改名）。固定次数模式下两者都是计数器 = 起始值 + 轮次 × 步长，默认 0 起、步长 1（即 0…N-1） |
| `{{ loop.index }}` / `{{ loop.item }}` | 最近一层循环的序号 / 元素 |
| `{{ now }}` | 当前时间（ISO 字符串） |

- 模板中 `{{ 表达式 }}` **独占整段**时保留原生类型（数字、布尔、数组、对象）；嵌入在文字中时转成字符串。
- **数字字符串自动转换**：变量、输入、接口返回里长得像数字的字符串（如 `"1"`、`"2.5"`、`" 5 "`、`"007"`）参与 `+ - * / // %` 运算或 `> < >= <=` 比较时，按数字计算（`"007"` 单独显示仍是 `007`，`"007" + 2` 得 9）；两个数字字符串相加也按数字算（`"1" + "2"` 得 3）。纯文本拼接请用 `~` 或与非数字字符串相加（`vars.word + "!"`）。`eq` 等条件规则本身已对数值/布尔做宽松比较。
- 节点输出统一挂在 `nodes.<变量别名>.output` 下；变量别名在同一流程内必须唯一。

### 5.4 循环写法

```
触发器 → 循环开始(遍历 {{ nodes.http_1.output.body.list }}，body 出口)
        → 拼接文本(第 {{ index }} 条：{{ item }})
        → 循环结束(收集 {{ nodes.tpl_1.output.text }})
循环开始(done 出口) → 发送消息 / 模板引用 {{ nodes.loop_1.output.results }}
```

- 「循环结束」会自动回到「循环开始」的 `body` 开始下一轮；全部结束后从 `done` 出口继续。

**固定次数计数循环（不需要手写 i 加一）**

```
触发器 → 循环开始(模式=固定次数，次数=10，起始值=1，步长=1，序号/元素变量名都叫 i，body 出口)
        → 发送消息(来源=直接编辑单条消息，文本内容“第 {{ i }} 次”，无需消息包)
        → 循环结束(collect 可留空)
```

- 每一轮 `i`、`index`（改名后为 `i`）、`loop.index` 都会自动取 `起始值 + 轮次 × 步长`：上面配置依次是 1、2、…、10，循环结束后最后一轮值为 10；起始值 0、步长 1 时保持原来的 0…N-1 行为。
- 起始值、步长和循环次数都可填数字或模板表达式（如 `{{ trigger.start }}`）；步长可为负数或小数。
- 支持嵌套循环；上游数组长度超过「最大循环次数」会在运行时失败。
- 全流程执行步数上限 5000，防止死循环。

### 5.5 单节点测试与手动运行

- 属性面板底部「单节点测试」支持 HTTP / 脚本 / 条件 / 多分支 / 设置变量 / 拼接文本，不会写运行日志；引用上游输出时可在测试上下文 JSON 里手工提供 `{"trigger":{...},"vars":{...},"nodes":{"http_1":{"output":{...}}}}`。
- 顶部「运行」运行的是**已保存的版本**，会真实执行接口、脚本并推送消息，写入运行日志与推送日志。
- 「发送消息」节点不提供单节点测试（会真实推送并计入日志）。

---

## 6. 脚本库

- 支持 `.py`（使用服务内置 Python 解释器）与 `.js`（需要 PATH 中有 `node`），UTF-8 编码，默认单文件 ≤ 512KB；可在页面在线编辑并保存。单文件上限可在「系统设置 → 脚本上传上限」按 KB 调整（1 KB–50 MB，默认 512 KB），上传文件与在线保存都按新上限校验，保存后立即生效、无需重启。
- **约定**：stdin 收到 JSON 对象（「运行脚本」节点里配置的 args，值支持模板表达式且保留原生类型）；stdout 必须是合法 JSON（整段 JSON，或最后一行是合法 JSON）；`stderr` 与退出码会记入失败日志。
- 默认超时 30 秒，可在节点里设为 1–300 秒；超时会强制结束整个进程树（Windows 使用 `taskkill /F /T`）。
- **脚本库在线测试**：上传后自动打开编辑抽屉并定位到「测试脚本」，也可以在脚本卡片上点「测试」。像工作流「运行脚本」节点一样点「添加参数」逐个填参数名和值（如 `a=5`、`b=3`），会组成 JSON 对象经 stdin 传入并直接试跑已保存脚本（接口 `POST /api/scripts/{id}/test`，可选超时 1–300 秒），显示 stdout 解析出的 JSON、stderr 与耗时；失败会显示退出码 / 非 JSON / 超时等原因。参数值按 JSON 自动识别类型（`5` → 数字、`true` → 布尔、`"5"` → 字符串，其余按纯文本），面板下方会实时预览实际传入的 JSON。测试**不写入**工作流运行日志和推送记录，也不需要先建工作流；有未保存修改时需先保存再测。
- 首版不实现在线安装 pip / npm 依赖；Node 的 stdout 上限 2MB。

Python 示例：

```python
import json, sys
data = json.load(sys.stdin)          # 节点里配置的参数
result = {"message": f"你好，{data.get('name', '世界')}！"}
print(json.dumps(result, ensure_ascii=False))
```

Node.js 示例：

```js
const fs = require("fs");
const data = JSON.parse(fs.readFileSync(0, "utf8") || "{}");
console.log(JSON.stringify({ message: `你好，${data.name || "世界"}！` }));
```

---

## 7. 定时调度规则

- 在触发器节点开启「启用定时触发」，用可视化方式选择按分钟 / 每小时 / 每天 / 每周 / 每月，或直接写 5 字段 Cron（分 时 日 月 周）并选时区，保存前可预览未来 5 次执行时间。
- 定时触发使用触发器输入变量的**默认值**；必填输入必须有默认值，否则保存时校验不通过。
- 调度器每 2 秒检查到期任务；**错过的定时不补跑**；同一工作流上一次尚未结束时，本次定时记为「已跳过」（`skipped`）。
- 服务重启时，上次遗留的「运行中」记录会标记为失败（原因：服务重启，运行中断）。
- 时间按所选时区（默认 `Asia/Shanghai`）计算；手动运行不受定时影响。

---

## 8. 日志、安全与数据

### 8.1 日志

- 两类日志：**工作流运行**（每步节点状态、输入、输出、耗时、错误、最终上下文）与**消息推送记录**（每次 Webhook 请求体、响应体、耗时、错误）。
- 运行记录与推送记录保留 **7 天**，每小时自动清理，也可在「系统设置 → 安全与维护」手动清理；脚本上传上限在「系统设置 → 脚本上传上限」调整。
- 日志中的密钥值、Authorization / Cookie / `x-api-key` 等敏感头会自动脱敏为 `••••••`。

### 8.2 安全设计

- 单管理员登录：密码使用 scrypt 加盐哈希；HttpOnly + SameSite=strict 会话 Cookie（7 天）；登录失败限流（5 分钟内 8 次）。
- 群机器人 Webhook 与密钥库使用 Fernet 加密存储，加密密钥位于 `data/secret.key`；页面与接口只返回掩码 / 末 4 位。
- 页面带 CSP 等安全响应头；Windows 版默认只监听 `127.0.0.1`；Docker 版容器内以非 root 用户（uid/gid 1000）运行并以 `0.0.0.0` 监听容器端口，对外暴露范围由端口映射控制（建议仅内网 / 反向代理 + HTTPS，见 [Docker/README.md](Docker/README.md)）。
- **不要**把 `data/` 目录、`secret.key`、Webhook 地址提交到 GitHub 或发到公开群；`.gitignore` 已排除这些路径。若 Webhook 泄露，请在企业微信群里重置 / 移除该消息推送。

### 8.3 数据目录与备份

```
data/
├─ reminder.db      SQLite 数据库（WAL 模式）
├─ secret.key       Fernet 加密密钥（丢失后已存 Webhook 与密钥无法解密）
├─ media/           图片 / 文件 / 语音素材
├─ scripts/         脚本文件
└─ tmp/             临时文件
```

停止服务后整体复制 `Windows\data\` 即可完成备份与迁移。Docker 版数据在命名卷 `wecom-reminder-hub-data` 中，备份 / 恢复命令与绑定宿主机目录的权限说明见 [Docker/README.md](Docker/README.md)。

---

## 9. 目录结构

```
.
├─ Docker/                    【Docker 版】完整独立源码
│  ├─ app/ frontend/          后端（FastAPI）与前端（React 18 + Vite 6 + @xyflow/react）
│  ├─ examples/ tests/        sum.py/sum.js 示例脚本；后端测试与浏览器冒烟脚本
│  ├─ requirements.txt
│  ├─ Dockerfile              多阶段构建（Node 22 构建前端 + Python 3.13-slim + Node 22 运行时）
│  ├─ docker-compose.yml      NAS / Linux 一键启动（命名卷 wecom-reminder-hub-data）
│  ├─ .env.example            compose 环境变量示例（复制为 .env）
│  ├─ .dockerignore
│  └─ README.md               Docker 部署、备份恢复、反向代理、GHCR 拉取详解
├─ Windows/                   【Windows 版】完整独立源码
│  ├─ app/ frontend/          同上（独立副本）
│  ├─ examples/ tests/        同上（独立副本）
│  ├─ requirements.txt
│  ├─ start.bat               Windows 一键启动（源码或 Release zip）
│  ├─ start-dev.bat           Windows 开发模式（后端热重载 + Vite）
│  └─ README.md               Windows 版启动说明
├─ app 目录内部（两个版本相同）：
│  ├─ main.py / config.py / db.py / security.py / templating.py
│  ├─ wecom.py / messaging.py / scripts_store.py / script_runner.py
│  ├─ engine.py / scheduler.py / routers/
├─ .github/workflows/         CI（两个版本）、Docker 构建与 GHCR 发布、Windows 便携 zip 发布
├─ .github/ISSUE_TEMPLATE/    Bug / Feature 模板
├─ .gitignore / .gitattributes / .editorconfig
├─ README.md / LICENSE / SECURITY.md / CONTRIBUTING.md
```

> `Docker/` 与 `Windows/` 中的 `app/`、`frontend/`、`examples/`、`tests/` 是两份独立副本（按发布需求各放一套完整源码）；修改功能时请同步两边，CI 会分别测试两个文件夹。

---

## 10. 常见问题

**Q：发送失败提示 `errcode 93000` 或「invalid webhook url」？**
A：Webhook 地址或 key 不正确。到群聊「消息推送」重新复制完整地址（形如 `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...`）。

**Q：为什么一次组合消息在群里显示为好几条？**
A：企业微信限制一条请求只能带一个 `msgtype`，组合包就是按顺序逐条发送；每条约占 20 条/分钟配额中的 1 条。

**Q：Node.js 脚本报「未找到 node」，但我电脑明明装了 Node？**
A：最常见的原因是服务进程是在安装 Node 之前启动的——正在运行的 `start.bat` 窗口继承的是旧的 PATH。关掉窗口重新双击 `start.bat`（若从旧命令行窗口启动，也把那个窗口关掉重开），再到「系统设置 → 运行环境」点重新检测即可看到版本号。新版本还会自动兜底查找 `C:\Program Files\nodejs\node.exe`、`%LOCALAPPDATA%\Programs\nodejs\node.exe` 和 nvm 的 `NVM_SYMLINK`，只要装在标准位置，即使 PATH 没刷新也能跑 `.js`。仍不行就用命令行执行 `node --version` 确认 Node 20+ 可用。

**Q：定时没有按预期触发？**
A：依次检查：工作流是否启用；触发器是否开启定时并保存成功（卡片上会显示下次执行时间）；时区是否正确；上次运行是否未结束（会记为已跳过）；服务当时是否在运行（错过的定时不会补跑）。

**Q：上传语音提示格式不支持？**
A：群机器人仅支持 AMR 格式语音（`.amr`，≤ 2MB、≤ 60 秒）。

**Q：修改了前端代码怎么生效？**
A：在对应版本的 `Windows\frontend` 或 `Docker/frontend` 目录执行 `npm run build`，刷新页面即可；开发调试可在 `Windows` 目录用 `start-dev.bat`（Vite 热更新，访问 http://localhost:5173）。两边前端是独立副本，要同步发布请都改。

**Q：Docker 版怎么改端口、备份数据、忘记密码？**
A：`APP_PORT` 在 `Docker/.env` 修改；数据保存在命名卷 `wecom-reminder-hub-data`（容器内 `/app/data`），备份 / 恢复、绑定宿主机目录的权限（`chown 1000:1000`）、反向代理等见 [Docker/README.md](Docker/README.md)。忘记管理员密码同样是在 `reminder.db` 的 `settings` 表删除 `admin_username`、`admin_password_hash`、`admin_updated_at` 三行后重启（容器内可用 `docker compose exec reminder-hub python` 操作该库）。

**Q：Docker 构建时装不上 Node.js？**
A：容器运行时需要访问 `deb.nodesource.com` 安装 Node.js 22。网络不通时在 `Docker/.env` 设置 `INSTALL_NODE=false`，在 `Docker/` 目录重新 `docker compose up -d --build`；`.py` 脚本不受影响，仅 `.js` 脚本不可用。

**Q：忘记管理员密码？**
A：停止服务，用任意 SQLite 工具打开 `Windows\data\reminder.db`（Docker 为卷里的 `/app/data/reminder.db`），删除 `settings` 表中 `key` 为 `admin_username`、`admin_password_hash`、`admin_updated_at` 的三行，再启动 `start.bat` 会重新进入首次初始化（机器人、消息包、工作流等数据不受影响）。也可以在无管理员时通过 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 环境变量引导创建。

---

## 11. 开发与测试

```bat
cd Windows
.venv\Scripts\python.exe tests\test_core.py       :: 认证、机器人、8 类消息、分支工作流等
.venv\Scripts\python.exe tests\test_advanced.py   :: 脚本、密钥脱敏、循环、调度、日志清理等
```

`Docker/` 文件夹里有一份同样的 `tests/`，在 `Docker/` 目录执行 `python tests/test_core.py`、`python tests/test_advanced.py` 即可验证 Docker 版源码（CI 也会分别测两个文件夹）。

以上测试使用各自目录下的本地 mock 上游服务（`tests/mock_upstream.py`），不会访问真实企业微信。浏览器端冒烟脚本通过 CDP 驱动无头 Chrome：`tests/ui_smoke.mjs`（登录、消息工坊、画布、运行抽屉、日志与设置页）、`tests/ui_instant.mjs`（即时消息）、`tests/ui_workflow_inline.mjs`（画布节点面板的计数循环起始值/步长与流程内联发送编辑）、`tests/ui_script_test.mjs`（脚本库测试面板：上传后点测试、传参运行、成功/失败结果展示）；需先启动服务与 Chrome 远程调试端口，见各脚本头部注释。

GitHub Actions（`.github/workflows/`）：

- `ci.yml`：每次 push / PR 对 `Windows/` 与 `Docker/` 两个文件夹**分别**运行后端 `test_core.py` + `test_advanced.py`（Windows Runner，带 Node 22）和前端 `npm ci && npm run build`；
- `docker-publish.yml`：以 `Docker/` 为构建上下文构建镜像，并在容器内验证 `/api/health`、首页 HTML 与内置 Node 版本；push `main` 或 `v*` 标签时推送 `linux/amd64` + `linux/arm64` 镜像到 GHCR，并在配置了 `DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` Secrets 时同步推送 Docker Hub；
- `release-windows.yml`：push `v*` 标签（或手动触发）时构建 `Windows/frontend` 并打包 `wecom-reminder-hub-windows.zip`（含预构建的 `frontend/dist`、`start.bat`、`app`、`examples`、`Windows/README.md`、LICENSE，zip 根目录直接就是 Windows 版目录结构），上传为 Release 附件和 Actions artifact。

---

## 12. GitHub 仓库与发布说明

### 12.1 两个版本在同一仓库

| | Docker 版（`Docker/`） | Windows 版（`Windows/`） |
| --- | --- | --- |
| 目录入口 | `Docker/Dockerfile`、`Docker/docker-compose.yml`、`Docker/.env.example`、`Docker/README.md` | `Windows/start.bat`、`Windows/start-dev.bat`、`Windows/README.md`（Release 里还有预构建前端 zip） |
| 完整源码 | `Docker/app`、`Docker/frontend`、`Docker/examples`、`Docker/tests` | `Windows/app`、`Windows/frontend`、`Windows/examples`、`Windows/tests` |
| 运行环境 | 容器内 Python 3.13 + Node.js 22 | 本机 Python 3.10+（`.js` 脚本需 Node 18+） |
| 数据位置 | 命名卷 `wecom-reminder-hub-data` → `/app/data` | `Windows\data\` |
| 监听 | 容器 `0.0.0.0:8765`，由宿主机端口映射控制暴露 | 默认 `127.0.0.1:8765` |
| 自动构建 | GHCR 多架构镜像（`latest`、分支名、`v*` 标签、SHA） | Release 附件 `wecom-reminder-hub-windows.zip` |

`Docker/` 与 `Windows/` 是两份**独立完整**的源码副本（按需求各自包含后端、前端、示例脚本与测试），根目录只保留 README、LICENSE、SECURITY、CONTRIBUTING 与 GitHub 配置。`.gitignore` 已排除任意层级的 `data/`、`testdata/`、`.venv/`、`node_modules/`、`frontend/dist/`、`frontend/.vite/`、`.env`、`release/`，仓库不会包含任何密钥、Webhook 或运行数据。

### 12.2 上传到 GitHub 的步骤

```bash
cd <项目目录>
git init -b main
git add -A
git commit -m "feat: 企微提醒台初始版本（Docker + Windows）"
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

推送前可用 `git status` 确认暂存区只有 `Docker/`、`Windows/`、根目录文档与 `.github/`，没有 `data/`、`.venv/`、`node_modules/`、`frontend/dist/`、`.env`、`.workbuddy/`。仓库默认分支建议设为 `main`；Actions 默认已开启，GHCR 首次发布后请到仓库 Packages 把镜像包设为 Public（或登录后拉取）。

### 12.3 发版流程

```bash
git tag v1.0.0
git push origin v1.0.0
```

推送标签后自动完成：GitHub Release（附 `wecom-reminder-hub-windows.zip` 与自动生成的更新说明，见 `release-windows.yml`）、GHCR `ghcr.io/<owner>/<repo>:v1.0.0` 与 `:latest` 多架构镜像（`docker-publish.yml`）。`workflow_dispatch` 也可手动触发打包 / 构建（手动触发不会创建 Release，zip 在 Actions artifact 里）。

### 12.4 许可

MIT License，见 [LICENSE](LICENSE)。安全披露方式见 [SECURITY.md](SECURITY.md)，参与开发见 [CONTRIBUTING.md](CONTRIBUTING.md)。
