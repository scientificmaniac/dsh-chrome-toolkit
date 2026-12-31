# dsh-chrome-toolkit — 给 DeepSeek Harness 的 Chrome DevTools

[中文](README.md) | [English](README.en.md)

通过 [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) 让 DeepSeek Harness（DSH）的 agent 操作一个真实 Chrome：导航、点击、输入、截图、DOM/无障碍快照、控制台、网络、性能追踪等。

本仓库根目录就是一个 DSH bundle 插件：`package.json` 声明 `dsh.bundle`，`cordis.patch.yml` 是宿主层补丁，通过 `dsh-chrome-toolkit` 向 DSH MCP 管理器注册服务器。**本版固定使用 `chrome-devtools-mcp@1.17.0`，不再跟随浮动版本。**

> [!IMPORTANT]
> **默认是“可信会话里的日常调试”，不是全盘放行，也不是匿名或沙箱浏览。** 浏览器工具能读页面、Cookie、请求和登录态，并把页面内容带进模型上下文与会话日志。默认不授予任何项目目录；要读写项目文件，必须由用户明确确认目录后用 `--workspace` 单独授权。

## 0.3.0 新增功能

- **本地设置页**：`npm run settings -- --profile desktop` 启动仅监听 `127.0.0.1` 的临时设置服务，终端会打印带一次性令牌的访问链接（勿转发；按 Ctrl+C 关闭，空闲 15 分钟自动退出）。页面默认只读取和预览当前 profile 的实例；先“预览变更”再“备份并写入”，替换同名实例需勾选确认，写入前自动备份原 patch；若预览后 patch 被外部修改、令牌过期或重复提交，写入会被拒绝。替换会覆盖目标实例的整个 `config`，包括手写选项。
- **更准确的诊断**：`npm run doctor -- --profile desktop` 在 Windows 按 DSH 宿主进程树筛选属于目标 profile 的 MCP 进程，区分 npx 外壳与真实 server，并核对上游版本与完整启动参数；可加 `--host-pid <PID>` 缩小到指定宿主。`match` 只表示磁盘配置与进程参数一致，连接状态仍以 DSH 的 MCP 管理器为准；`unknown` 不代表异常或已连接。非 Windows 平台不提供进程核对。
- **逐会话隔离（实验）**：`node scripts/preset.mjs privacy-first --per-session`（或设置页勾选）为每个新 Agent 单独挂载隔离的 MCP 客户端，随 Agent 回收，不经过全局 MCP 管理器，并强制要求 `--isolated`。启动开销增加；不同 Agent 不再共享标签页与登录态，但显式授权目录和系统临时目录仍然共享。默认保持原有实例模式。
- **更安全的审批与超时**：审批提示只显示页面 ID、URL 源（协议/主机/端口）、文件数与是否写入指定路径，不包含脚本、表单、凭据、查询串或完整路径；审批服务异常时直接拒绝。调用超时会向 DSH 调用链发送取消信号并等待真实调用收尾；取消是协作式的，不能保证 Chrome 已停止工作，重试前请检查页面。
- **许可证**：仓库以 MIT 许可证发布，版权归 YuziSka 与 Nauchnyy-urod；本插件最初源自 [yuzi-ska/DSH-Chrome-devtools](https://github.com/yuzi-ska/DSH-Chrome-devtools)，v0.2.0 起由 Nauchnyy-urod 大幅重写。见 [LICENSE](LICENSE)。

## 0.4.0 新增功能：DSH 0.4.1 适配、调用链诊断与原生设置

- **兼容性重验**：已在 DSH Desktop `0.4.1-alpha.1` 实机验证：桌面主会话与子代理均可见 38 个 `mcp__chrome-devtools__*` 工具并成功调用；默认 PTC（`run_code`）模式下 `tools["mcp__chrome-devtools__list_pages"]({})` 正常。headless 模板默认不含 `mcpManager`，测试 profile 需显式启用 `credentials` 与插入 `mcp-manager` 后插件才激活。
- **修复冷启动首步竞态**：0.4.1 的 PTC 模型步骤可能早于 MCP 首次连接完成就开始，导致首步拿到的 `tools` 中还没有 Chrome 工具（报 `tools.mcp__chrome-devtools__... is not a function`）。共享模式现在在插件激活阶段等待本实例首次连接尝试结束（`waitForInitialConnection`：`connected`、`reconnecting`、`failed` 等都立即放行，旧管理器没有 `list()` 时跳过），因此首个模型步骤开始时工具已注册。逐会话隔离模式本身在 `agent/created` 中挂载客户端，无需此等待。
- **审批**：0.4.1 的审批机制未改动 `tools/pre-execute` 与 `approval.request` 契约。实机在 headless（`danger-full-access`、`--approval-policy ask`）下无审批通道时，`navigate_page` 在插件闸门被拒并返回 `Chrome 操作未获批准`，未进入浏览器。另在隔离测试 profile 用仅测试用的 `approval/request` 应答器返回 `allowed-once`，实测 `fill`、`fill_form`、`click`、`new_page` 经真实审批服务放行并完成页面操作；真实人工点击审批卡片仍按联调清单验收。
- **调用链诊断**：新增 `diagnostics`（默认 `true`）与 `diagnosticsFile`。每次 Chrome 工具调用记录决策门、审批耗时、派发（浏览器执行+传输）耗时、宿主收尾与策略残余时间；连接事件记录首次就绪毫秒数与状态序列；其它工具记录是否落在 MCP 就绪窗口内。不记录参数、脚本、URL、页面内容或模型输出，写入失败不影响调用。查看报告：`npm run diagnostics`。字段定义、判读表与限制见 [调用链诊断](docs/diagnostics.md)。

- **实机对照评测**：同一 DSH 0.4.1、同一模型和本地校验页，各跑 8 轮：旧版 v0.2.0 为 7/8、新版 v0.4.0 为 8/8，成功轮平均耗时约 23.47 vs 23.32 秒；全部错误均为模型漏传 `pageId`，唯一失败是旧版模型报错后早停，差异不能归因于插件可靠性，样本也不足以宣称提速。方法与拆解见[实机对照评测](docs/benchmark.md)。
- **原生设置（第一步）**：在 DSH 0.4.1 的「插件」→ `dsh-chrome-toolkit` →「设置」页渲染原生表单，可热更新三个 `.volatile()` 字段：审批策略 `policy`（`ask`/`deny`）、单次调用预算 `toolCallTimeoutMs`（正整数毫秒）与始终禁止的工具 `denyTools`。保存写入目标 profile 的补丁，立即约束后续调用；进行中的调用保留启动时的超时预算，新策略不追溯已获批准的调用。其余字段（启动参数、实例名、隔离、诊断路径等）不改 schema 为 volatile，仍需用 profile 补丁或 `scripts/preset.mjs`，并重启宿主。原生表单不替代独立设置服务的令牌访问、预览、勾选确认与备份流程。

实机联调步骤见[联调清单](docs/manual-checks.md)；`npm test` 只跑离线测试，不启动 DSH 或 Chrome。

## 快速使用

需要 DSH 的 mcpManager 与 tools 服务。最新实机验证版本为 Desktop `0.4.1-alpha.1`（此前记录为 `0.4.0-alpha.1`）。实例状态与恢复由 MCP 管理器负责。导航、脚本、上传、页面交互、文件导出和未知工具逐次请求 DSH 审批；0.4.1 的 Auto 模式可能按模型回复合并审查，但审批策略为 `never` 或没有审批通道时一律拒绝，插件不会绕过宿主审批。普通快照和截图仍可读取页面。按需加载后的调用也要审批。超时后后台任务可能仍在运行。

默认预览。加 `--apply desktop` 备份并写入，覆盖已有条目另加 `--replace`，重启生效。额外实例强制隔离，同一实例仍跨会话共享。可选 `--policy deny`、`--deny upload_file` 或 `--mode slim|light|memory|mock`。Host 仅接受预设支持的参数，后文上游自定义浏览器参数仅供参考。

```bash
npm run settings -- --profile desktop          # 本地设置页，终端打印临时链接
npm run doctor -- --profile desktop --probe
npm run diagnostics                          # 读取调用链诊断 JSONL 并输出阶段耗时报告
node scripts/preset.mjs --help
node scripts/preset.mjs privacy-first --instance audit --on-demand --idle 30m --timeout-ms 300000
npm run test:browser
```

在 Web/Desktop 的 DSH 0.4.1 中，进入「插件」→ `dsh-chrome-toolkit` →「设置」可直接修改审批策略、调用预算与禁止工具列表；独立设置服务仍保留其余字段的预览、备份与写入能力。

## 默认安全与隐私基线

`cordis.patch.yml` 的默认配置等价于 [日常本地调试预设](presets/daily-debug.yml)：

| 项目 | 默认值 | 含义与边界 |
|---|---|---|
| 上游版本 | `chrome-devtools-mcp@1.17.0` | npx 每次都解析这个精确版本；没有全局安装步骤，首次需要联网下载并进入 npx 缓存。 |
| 遥测 | `--no-usage-statistics`、`--no-performance-crux` | 关闭 MCP 的 Google 使用统计，并禁止性能追踪把页面 URL 发给 CrUX API；不承诺关闭 Chrome 自身活动。 |
| 更新检查 | `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1` | 在 MCP 行 `env` 中设置，不查询 npm 的新版本；升级是显式 PR。 |
| 网络头 | `--redactNetworkHeaders` | **只脱敏部分敏感请求/响应头**，不是请求体、响应体、URL 或全量 DLP。需要原始鉴权头排障时，只有在可信场景才显式另做覆盖。 |
| 页面 JS 求值 | 默认保留，可去掉 | 日常预设为可用。`--no-javascript-evaluation` 会关闭 `evaluate_script`、`set_logpoints`、slim evaluate 和 `navigate_page.initScript`，并拒绝 `javascript:`、`data:`、`vbscript:` 导航；它**不是 JS 沙箱**，页面自身及点击/输入触发的脚本仍运行。本仓库预设不开启 `--experimentalDevtools`：上游说明它把 DevTools UI 暴露给输入工具，可经由 Console 求值，**不受** `--no-javascript-evaluation` 限制。 |
| 本地文件导航 | `--no-file-navigations` | 拒绝 MCP 的 `new_page`、`navigate_page`、slim navigate、`install_pwa`、`launch_pwa` 发起的 `file:` URL（含指向 `file:` 的 `view-source:`）。不限制其他方式读文件，也不是 OS 沙箱。 |
| 有头 / 隔离 | 默认有头且**不**隔离 | 弹出可见 Chrome 窗口并使用专用持久调试 profile，重启后登录态可能保留；不是你的日常 Chrome profile。严格场景选隔离预设。 |
| 目录授权 | **无 `--workspace`** | MCP 文件能力默认只在操作系统临时目录内；不会读取项目、主目录或全盘。授权方式见下文。 |

隐私开关是分层取舍：有的任务需要保留登录态或求值，有的不需要。不要把一个配置当成所有调试任务的默认。所有参数只影响 `chrome-devtools-mcp` 服务器的行为，不能阻止目标网站收到你的浏览请求，也不能阻止浏览器访问网络或本机服务。

## 预设：按场景选择

预设文件都是**完整的用户层覆盖条目**，不是可单独追加到 `args` 的片段。一次只选择一种覆盖。

| 预设 | 适用场景 | 有头/持久 | JS 求值 | `file:` 导航 | 网络头 | 默认目录 |
|---|---|---|---|---|---|---|
| [daily-debug.yml](presets/daily-debug.yml) | 日常可信本地调试；与 bundle 默认等价 | 有头，专用持久 profile | 可用 | 禁止 | 脱敏 | 仅临时目录 |
| [privacy-first.yml](presets/privacy-first.yml) | 不希望留下登录态、不需要模型直接求值 | `--headless --isolated` | **禁用入口** | 禁止 | 脱敏 | 仅临时目录 |
| [headless-automation.yml](presets/headless-automation.yml) | 无头自动化，仍需 `evaluate_script` | `--headless --isolated` | 可用 | 禁止 | 脱敏 | 仅临时目录 |
| [local-project.yml](presets/local-project.yml) + 脚本 | 调试经确认的本地项目；允许本地 HTML 文件导航 | 有头，专用持久 profile | 可用 | 允许 | 脱敏 | 经确认的工作目录，可多个 |

共同基线：固定精确版本、关闭遥测与更新检查、设置 `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1`。`privacy-first` 实测 `tools/list` 为 **36** 个（`evaluate_script`、`set_logpoints` 不注册），其余默认场景为 **38** 个。

- **`--isolated`**：为这次服务器进程创建全新临时 Chrome profile，关闭时清理；因此不保留上次登录态。它**不隔离同一个服务器进程内的不同 DSH 会话**，它们仍共用同一个浏览器。无头模式只是不显示窗口，不是隐身或反检测保证。
- **`--redactNetworkHeaders`**：在严格预设中仍开启；若确需查看原始鉴权头，请为自己明确批准的高级排障场景单独移除该参数并审阅风险，不要把它从团队默认里删掉。
- **`--headless`**：适合自动化/CI；某些网站的行为或反机器人策略与有头不同，遇到渲染差异应换有头预设。
- 不要启用已弃用的 `--allow-unrestricted-paths` 作为“修复”；它等价于把整个文件系统根交给 MCP 文件工具。

### 正确地用用户 profile 覆盖默认配置

**不要改安装包缓存、`node_modules`、bundle 的 `cordis.patch.yml` 或 npx 缓存来配置个人场景。** DSH 的用户 profile patch 层按同一 `id: mcp-chrome-devtools` 覆盖 bundle 的整块 `config`：

1. 找到正在使用的 profile（例如 `desktop`、`web`；以实际启动 profile 为准）。用户层文件是 `%USERPROFILE%\.dsh\profiles\<profile>\cordis.patch.yml`（macOS/Linux 为 `~/.dsh/profiles/<profile>/cordis.patch.yml`；若设置了 `DSH_HOME` 则在其下）。
2. 把所选预设的**整个条目**（从 `- id: mcp-chrome-devtools` 到 `failOnStartupError: false`，含 `env`）加入该用户层文件。若已有同 id 的覆盖，替换它，不要叠出多个互相矛盾的覆盖；也不要只复制 `args`，同 id 的 `config` 是整块替换，漏字段会退回不安全的默认值。
3. 重启 DSH 宿主。bundle 的新增行和用户层配置都在启动时装配，热重载不能保证替换本次进程已启动的服务器。重启后检查实际日志 / 启动参数，再调用工具。

也可以把预设追加到用户层文件（先确认文件现有内容，再做备份）：

```powershell
# Windows PowerShell；profile 名和 DSH_HOME 按实际修改。
$userPatch = Join-Path $env:USERPROFILE '.dsh\profiles\desktop\cordis.patch.yml'
Get-Content .\presets\privacy-first.yml | Add-Content -Path $userPatch -Encoding utf8
# 然后重启 DSH 宿主。
```

```bash
# macOS / Linux
cat presets/privacy-first.yml >> "$HOME/.dsh/profiles/desktop/cordis.patch.yml"
# 然后重启 DSH 宿主。
```

注意：用户层的 YAML 是顶层列表；预设文件本身已经从 `- id:` 开始，**不要**把整个文件缩进塞到 `cordis.patch.yml` 的 `- insert:` 之下。要恢复默认，删除用户层对应 id 的覆盖并重启（或改成日常预设）。

### 恢复项目文件能力：显式确认的 `--workspace`

上游 `--workspace=<目录>`（可重复，单次传值）把该目录加入 MCP 文件工具的允许根。本插件**没有**默认授予任何路径。必须由用户明确确认“允许哪个目录”，不要把整个磁盘、用户主目录或无关项目作为默认。

推荐用仓库里的渲染脚本生成完整覆盖：

```bash
npm ci
# 可能先用 --help / 预览；目录必须是用户确认允许的具体目录，可重复 --workspace。
node scripts/preset.mjs local-project --workspace "D:\work\my-web-app" > my-local-project.yml
# 审阅 my-local-project.yml：它包含完整 config，并有 --workspace=<规范化绝对路径>。
# 把其中的完整条目替换进你的用户层 cordis.patch.yml，再重启宿主。
```

- `local-project` **必须**至少传一个 `--workspace`；脚本校验目录存在，规范化绝对路径并拒绝 `C:\`、`/` 等文件系统根。
- 也可给其他预设追加根，例如 `node scripts/preset.mjs headless-automation --workspace "D:\work\app"`，让无头自动化把截图/快照写入该目录或从该目录上传，同时保留无头、隔离、脱敏、禁 `file:` 导航。
- 上游始终把操作系统临时目录作为允许根；显式 `--workspace` 是**追加**而非替换它。因此“只读项目”不是文件权限模型：MCP 仍可在系统临时目录读写自动产物。默认只输出 YAML，指定 --apply 才写入。
- `--workspace` **只**约束 MCP 自身的文件读写参数（如 `upload_file`、显式截图/快照/trace/heap/报告路径、脚本 source/output，以及 `--no-file-navigations` 之外的文件导航）。它不是 OS/浏览器沙箱：Chrome 的网络请求、Cookie、缓存、正常下载目录、已打开页面能做什么，都不受目录白名单限制。只对可信会话和可信项目使用。

### 专用持久 profile 与覆盖方式

默认有头模式启动的是 chrome-devtools-mcp 的**专用调试 profile**，默认位置为当前用户主目录下的 `.cache/chrome-devtools-mcp/chrome-profile`（Windows 同样在 `%USERPROFILE%\.cache\...`，不是 `%LOCALAPPDATA%\Google\Chrome\User Data`）。它能在重启后保留你在其中登录的会话，也意味着调试资料本身含敏感数据，需像浏览器资料一样保护并定期清理。不要同时用别的进程打开同一个 `--user-data-dir`。

要换到另一个**空的、专用的**目录，在上游参数里加 `--user-data-dir <独立目录>`（或在启动 Chrome 前用其启动参数指定并配合 `--browserUrl` 连接）；不要指向你正在使用的日常 Chrome profile，也不要在 Chrome 仍占用该目录时覆盖它。`--browserUrl http://127.0.0.1:9222` 等连接方式是连接到你可能已手动启动的浏览器，不会代替你改它的资料目录，而且该浏览器默认可能已有真实登录态；仅在你明确要调试那个实例时使用。严格的临时态请用 `--isolated`，它每次服务器进程启动都用新临时资料并在结束清理。

## 文件边界、临时目录与自动产物（醒目说明）

> [!WARNING]
> **默认没有项目目录权限。** 未显式 `--workspace` 时，只允许系统临时目录（`os.tmpdir()`，Windows 通常是 `%TEMP%` 下的用户临时目录）。显式授权后，允许根 = 你给的目录 **加上** 系统临时目录。路径限制只作用于 MCP 的文件工具，不等同于数据不出本机：读到的截图、文本、源码和报告仍会进入模型上下文和会话日志。

| 工具 / 行为 | 默认写到哪里 / 读什么 | 限制与提醒 |
|---|---|---|
| `upload_file` | **只读取允许根内的已有文件**，把路径填入当前页面文件输入框 | 不是任意文件上传，也不是从系统剪贴板读文件。没有 `--workspace` 时不能上传项目文件；要上传先由用户确认目录并加入 `--workspace`，或把文件放到允许的临时目录。上传内容会发给当前页面。相对/越界路径不能绕过根校验。 |
| `take_screenshot`（无 `filePath`） | 小于 `2,000,000` 字节的截图通常直接作为工具结果内联返回，**不落盘**，但会进入模型上下文/日志 | 小图不等于不敏感，截图可能含页面全部可见信息。 |
| `take_screenshot`（无 `filePath`，大图） | 达到 `2,000,000` 字节阈值时自动保存到 `os.tmpdir()/chrome-devtools-mcp-*/screenshot.<png\|jpeg\|webp>` | 目录是随机生成的临时子目录；返回路径给模型，不会自动清理或自动发送。 |
| `take_screenshot`（显式 `filePath`） | 写到允许根内该路径；缺失的图片扩展名会按格式补全 | 越出允许根会被拒绝；需要项目输出时先显式授权目录。 |
| `screencast_start` | 未给 `filePath` 时自动录制到 `os.tmpdir()/chrome-devtools-mcp-*/screencast.mp4` | 自动临时目录启动失败会清理；显式路径必须在允许根内并补 `.mp4`。录制可能很大且含敏感画面。 |
| `lighthouse_audit` | **完整报告总会落盘**；未给 `outputDirPath` 时自动写到 `os.tmpdir()/chrome-devtools-mcp-*/report.json` 与 `report.html`（按请求的格式） | 显式 `outputDirPath` 必须在允许根内；对话中通常只得到压缩摘要/失败项，完整报告在磁盘、路径返回给模型。报告可含完整 URL、DOM 与网络信息。 |
| `performance_stop_trace` | 未给 `filePath` 时原始 trace **只在内存中解析**，无自动磁盘文件；摘要进入对话 | 只有显式 `filePath`（允许根内）才保存原始 trace：`.gz` 结尾 gzip 压缩，否则 JSON。原始 trace 仍可能含 URL、脚本与页面数据。 |
| `take_heapsnapshot` | `filePath` 是**必填**；必须在允许根内并补 `.heapsnapshot` | 不会自动落临时目录。堆快照可能包含页面内存里的凭据或用户数据。 |
| `take_snapshot`、`evaluate_script` 等 | 无显式输出路径时结果内联进工具响应/上下文/日志 | 传 `filePath` 等输出参数时受允许根限制；`get_network_request` 的请求/响应落盘参数、读脚本的 `sourcePath` 等也受同一根约束。 |

自动目录由上游用随机后缀创建；工具结果会把路径交给模型，但不会自动把大文件塞进对话或自动清除。它们可能长期留在临时目录，可能被系统清理策略清理，也可能被同服务器的其他会话读取；任务结束后请自行删除不再需要的产物。Windows 的真实临时根由 `[System.IO.Path]::GetTempPath()` / `TEMP` 决定，不要硬编码某个用户名。

## 共享浏览器、隐私与其他风险

- 这一行注册在宿主组合中，同一 profile 下所有 agent 与子 agent 都看得到 `mcp__chrome-devtools__*`。
- 同一 profile 只有一个常驻 MCP 服务器和一个浏览器进程：**所有会话共享标签页、Cookie、登录态、控制台、网络和控制缓冲**，一个会话可操作另一个会话的页面。多 agent 并行时要预期互相抢焦点/导航、读彼此数据。`--isolated` 只隔离服务器进程之间，不隔离同一进程内的会话。需要不同信任域时使用不同 DSH profile/独立实例并各自固定版本，不要让不受信任务共用你登录了重要账户的调试浏览器。
- 默认有头窗口可见，屏幕录制/旁路观看也可能暴露其中内容；无头不意味着不可见或匿名。
- 页面 DOM、截图、JS 返回值、控制台、请求/响应头与体、性能摘要、Lighthouse 报告都可能进入模型上下文与会话记录；`--redactNetworkHeaders` 只脱敏部分头，不脱敏正文、Cookie 内容或所有凭据，不能替代最小权限与及时清理。
- 浏览器能力接近高权限用户操作：可访问内网/本机服务、修改数据、发起请求。关闭使用统计不改变这一点；`--no-file-navigations` 和 `--workspace` 也不是完整沙箱。只让受信 agent 调试受信页面，并遵循目标网站与组织的安全策略。
- 本插件与 `dsh-mcp-client` 自动重连仅用于提高可用性；连续失败后工具会被卸载，必要时重启宿主。

## 自动生成的工具清单

以下区块由 `npm run tools:generate` 通过固定版本上游的真实 MCP `initialize` + `tools/list` 生成（默认隐私基线、不启动浏览器）；CI 的 `npm run tools:check` 会把运行时清单与已提交的 [机器快照](docs/tools.json)、[可读清单](docs/tools.md)和两份 README 对比，上游增删工具或改描述时检查会失败，不能静默漂移。不要手改标记之间的内容。

<!-- TOOLS:START -->
<!-- 自动生成：scripts/generate-tools.mjs，来源为固定版本的真实 MCP tools/list；请勿手改本区块。 -->

固定版本 `chrome-devtools-mcp@1.17.0`：实际 `tools/list` 返回 **38** 个工具（由上游 `annotations.category` 自动分组）。

| 上游类别 | 数量 | 工具（注册时带 `mcp__chrome-devtools__` 前缀） |
|---|---:|---|
| 调试与检查 `debugging` | 14 | `evaluate_script` · `get_console_message` · `get_css_styles` · `get_devtools_comments` · `lighthouse_audit` · `list_console_messages` · `open_devtools` · `resolve_devtools_comment` · `reveal_in_devtools` · `screencast_start` · `screencast_stop` · `set_logpoints` · `take_screenshot` · `take_snapshot` |
| 模拟 `emulation` | 2 | `emulate` · `resize_page` |
| 输入交互 `input` | 9 | `click` · `drag` · `fill` · `fill_form` · `handle_dialog` · `hover` · `press_key` · `type_text` · `upload_file` |
| 内存 `memory` | 1 | `take_heapsnapshot` |
| 页面与导航 `navigation` | 6 | `close_page` · `list_pages` · `navigate_page` · `new_page` · `select_page` · `wait_for` |
| 网络 `network` | 2 | `get_network_request` · `list_network_requests` |
| 性能 `performance` | 4 | `performance_analyze_custom_track` · `performance_analyze_insight` · `performance_start_trace` · `performance_stop_trace` |

上游描述与只读提示见 [自动生成的可读清单](docs/tools.md)，机器可读快照在 [docs/tools.json](docs/tools.json)。工具存在不等于每个都适合当前场景：例如禁用 JS 求值会关闭求值入口，详见下文预设。
<!-- TOOLS:END -->

严格隐私预设禁用 JS 求值后不注册 `evaluate_script`、`set_logpoints`（38 → 36）；`--no-javascript-evaluation` 也限制 `data:` 等 URL 导航，因此严格预设适合不需要这些能力的任务。工具“存在”不代表每个任务都该用；例如截图/追踪等产生大产物时注意上下文成本。

## 安装与卸载

**官方一键入口（需要 DSH 自带 `dsh` CLI）：**

```bash
dsh plugin --profile desktop add github:scientificmaniac/dsh-chrome-toolkit
```

把 `desktop` 换成你的 profile（如 `web`、`headless`）。安装后**重启宿主**；之后每个会话都能看到 `mcp__chrome-devtools__*`。npx 首次需要联网拉取固定版本并启动 Chrome；握手本身不会启动浏览器，第一次需要浏览器的工具调用才会启动。没有先装全局 `chrome-devtools-mcp` 的步骤，但 Node.js、npm/npx、兼容 Chrome 和 DSH 本身仍是前提。

卸载（先移除你加的用户层覆盖，避免留下失效引用；然后）：

```bash
dsh plugin --profile desktop remove dsh-chrome-toolkit
```

### 仓库安装脚本（开发 / 本地）

```bash
git clone https://github.com/scientificmaniac/dsh-chrome-toolkit.git
cd dsh-chrome-toolkit
npm ci
node scripts/install.mjs            # 安装到 web profile 的本地链接；改动重启后生效
node scripts/install.mjs --check    # 只读环境检查
node scripts/install.mjs --uninstall
```

`node scripts/install.mjs --help` 列出 `--profile`、`--dsh-home`、`--harness`、`--plugin-spec` 等选项；这是仓库内的便捷脚本，不是唯一的官方 `dsh plugin` 路径。

## 环境与兼容范围

| 依赖 | 本版实际要求 |
|---|---|
| DeepSeek Harness | 提供宿主与 `@deepseek-ai/dsh-mcp-client`；需要能加载 bundle patch。 |
| Node.js / npm | 上游 1.17.0 的 `engines` 为 `^20.19.0 \|\| ^22.12.0 \|\| >=23`；需要可用的 `npx`/npm（随 Node 安装；本插件也在 `package.json` 声明同一 engines 范围）。CI 用 Node 22。 |
| pnpm | `dsh plugin` 的包管理后端；缺失时按其提示安装或用 `corepack enable`。 |
| 浏览器 | 上游官方只支持 **Google Chrome 与 Chrome for Testing**，要求当前稳定版或更新版本（并对最新 Extended Stable 承诺修复支持）。其他 Chromium 或 Edge 可能偶然可用，但不在官方保证内，不要按“支持 Edge”来承诺。 |
| Chrome 通道 | 上游 1.17.0 的 `--channel` 实际取值为 `stable`（默认）、`beta`、`dev`、`canary`；没有 `msedge` 这个官方取值。注意区分上游 MCP 的 `--channel` 与 Chrome 自身启动参数的写法。 |
| 操作系统 | 上游支持 Windows、macOS、Linux；本仓库 CI 在 Ubuntu/Windows 上做静态检查与真实握手。真实浏览器行为受本机 Chrome 版本影响，升级需人工多系统验收。 |

## 配置参考

### bundle 默认行

```yaml
- insert:
    - id: mcp-chrome-devtools
      name: 'dsh-chrome-toolkit'
      config:
        serverName: chrome-devtools
        transport: stdio
        command: npx
        args:
          - '-y'
          - chrome-devtools-mcp@1.17.0
          - --no-usage-statistics
          - --no-performance-crux
          - --redactNetworkHeaders
          - --no-file-navigations
        env:
          CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1'
        toolCallTimeoutMs: 120000
        failOnStartupError: false
```

`serverName` 决定命名空间 `mcp__chrome-devtools__*`，同一组合中要唯一。`toolCallTimeoutMs` 是单次工具调用超时（慢页面/长追踪可调大）。`failOnStartupError: false` 让首次失败不阻塞宿主启动，由 `dsh-mcp-client` 退避重试/自动重连。请保留预设的 env。npx 的解析由 `dsh-mcp-client` 跨平台处理，Windows 不需要手工把 `npx` 改成 `.cmd`。

### 上游启动参数（放在 `config.args`）

| 参数 | 作用与注意 |
|---|---|
| `chrome-devtools-mcp@<精确版本>` | 本仓库固定 `@1.17.0`；不要写浮动标签。升级见后文。 |
| `--no-usage-statistics` / `--no-performance-crux` | 关闭 MCP 遥测 / CrUX URL 外发；均为上游布尔开关的否定写法。 |
| `--redactNetworkHeaders` | 默认关闭，本插件默认开启；只脱敏部分敏感头。 |
| `--no-javascript-evaluation` | 关闭求值工具入口并限制 `javascript:`/`data:`/`vbscript:` 导航；不是 JS 沙箱。 |
| `--no-file-navigations` | 拒绝指定工具的 `file:`/相关 `view-source:` 导航；不是文件系统沙箱。 |
| `--headless` / `--isolated` | 无窗口 / 每次服务器进程用临时新资料。二者默认都关；严格预设和无头自动化预设都开。 |
| `--workspace=<目录>` | 可为数组，重复传；只允许已确认目录，默认不加。始终另有系统临时根。 |
| `--channel <stable\|beta\|dev\|canary>` | 选择 Chrome 通道，默认 `stable`；可用 `--executablePath` 指定官方 Chrome/Chrome for Testing 可执行文件。 |
| `--user-data-dir <目录>` | 改专用调试资料目录；不要指向日常 Chrome 的活动 profile。 |
| `--browserUrl <http://...>` 等连接参数 | 连接已有浏览器而非由 MCP 启动，会继承该浏览器已有登录态与风险；不是默认。 |
| `--idleTimeout <如 30m>` | 上游 1.17.0 的空闲回收参数（默认禁用）；本版没有旧文档里的 `--keepAlive`。 |

完整列表以固定版本自带帮助为准：`npx -y chrome-devtools-mcp@1.17.0 --help`；官方 [docs/cli.md](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/cli.md) 的主分支可能领先于 1.17.0，不能代替对固定版本的核对。

## 固定版本、自动检查与显式升级 PR

- `cordis.patch.yml`、全部预设、`scripts/lib/upstream.mjs` 都只写 `chrome-devtools-mcp@1.17.0`；运行时清单也由真实握手核对服务器版本。
- `npm test`：离线验证版本、启动参数、隐私基线、完整覆盖、预设渲染与文档同步等不变量（见 `tests/`）。
- `npm run tools:check`：需要 npx 缓存或网络，启动固定版本 MCP 完成握手与 `tools/list`，比对快照和生成文档；不启动浏览器。CI 在 Ubuntu 与 Windows、Node 22 上执行 `npm test` 和 `npm run tools:check`。
- `npm run tools:generate`：有意变更后重新生成 `docs/tools.json`、`docs/tools.md` 与两份 README 标记区块，审阅差异后再提交。不要直接手改生成文档。

**升级流程（不会自动合并）：**

1. GitHub Actions 的 [`upstream upgrade proposal`](.github/workflows/upstream-upgrade.yml) 每周检查一次 npm 的 `latest`，也可手动 `workflow_dispatch` 输入精确版本。它只把上游版本当候选，不把浮动标签写进配置。
2. 工作流确认候选是 npm 上存在的精确版本；与当前锁定不同才运行 `scripts/upgrade-upstream.mjs <版本>`，同时更新固定 pin 与生成清单，执行 `npm test`、`npm run tools:check`。
3. 验证通过后推送到 `automation/upstream-<版本>` 分支并创建（或更新）待审阅 PR，绝不自动合并到默认分支。用默认 `GITHUB_TOKEN` 创建的 PR 可能不额外触发 `pull_request` 工作流；可配置 Actions secret `UPSTREAM_PR_TOKEN` 让它触发普通 PR CI。升级工作流自身的验证仍会先运行。
4. 审阅者必须读上游 release notes/diff，核对 Node/Chrome 兼容声明、真实 CLI 参数与新工具/权限变化，审阅生成清单差异，并在目标 Windows/macOS/Linux 上对真实浏览器做验收（导航、快照、截图、上传与工作区门禁）。握手检查只证明固定版本可启动、注册清单与文档一致，不等价于完整浏览器回归。
5. 人工合并并发布后，用户更新插件、审阅自己的用户层覆盖并重启宿主。本地复现升级提交：
   ```bash
   node scripts/upgrade-upstream.mjs 1.18.0   # 示例：换成已审阅的精确版本
   npm run tools:generate
   npm test
   npm run tools:check
   ```

## 故障排除

| 现象 | 检查 |
|---|---|
| 首次启动慢或 npx 下载失败 | 需要 npm registry 网络；包固定为 `1.17.0`，确认网络/镜像可取得该精确版本，而不是改回浮动标签。 |
| 重启后没有浏览器工具 | 确认安装到了实际启动的 profile、用户层 YAML 是完整条目且不是只写 `args`，查看宿主日志中 `mcp-client(chrome-devtools)` 的启动错误；新行必须重启，连续失败后工具会被卸载。 |
| Chrome 找不到或版本太旧 | 默认 `stable` 需要当前稳定版或更新的 Google Chrome；按官方支持范围安装 Chrome/Chrome for Testing，必要时用 `--executablePath` 指定路径。不要靠写不存在的 `--channel msedge`。 |
| 工具超时 | 默认每次 120 秒；慢网络、长 Lighthouse/trace 可调大 `toolCallTimeoutMs`，并检查浏览器是否卡住或目标页面阻止自动化。 |
| `--no-javascript-evaluation` 后某些工具/导航缺失 | 这是预期：求值入口不注册，`javascript:`/`data:`/`vbscript:` 导航被拒。不要为绕过单个报错而在严格预设中静默重开；换经确认的适用预设或改变任务方法。 |
| 想读本地项目或上传文件却报路径不允许 | 默认只允许系统临时目录。让用户确认目录后用 `--workspace=<目录>` 生成完整覆盖并重启；不要把路径限制改成全盘放行。 |
| `--workspace` 后仍不能写入 | 检查写的是规范化后允许根内的目标；允许根还包括系统临时目录但不包括任意项目目录。浏览器下载或页面自身写入不受此参数控制。 |
| 从本地链接切到 GitHub 源时 Windows 报 EPERM | 先 `dsh plugin remove` 再 `add`，避免 pnpm 无法用 junction 覆盖旧链接。 |
| npm scripts 报缺少 `yaml` | 在仓库根运行 `npm ci`；脚本依赖已随 package.json 锁定。 |
| `npm run settings` 页面打不开或提示“请使用终端显示的完整链接” | 必须用终端打印的完整链接（含 `#` 后的临时令牌），不要只打开 `http://127.0.0.1:<端口>/`；令牌只对当前进程有效，Ctrl+C 或空闲 15 分钟后失效，重启后重新复制。 |
| 设置页写入提示“配置已变化，请重新预览”或“请重新预览并确认覆盖范围” | 预览后 patch 被其他插件或手工修改、预览超过 2 分钟、nonce 已用过，或替换同名实例时未勾选确认；重新预览并按提示勾选。 |
| `doctor` 显示“无法唯一核对全部实例”或“进程信息不可用” | 这是 `unknown`，不代表异常或已连接：确认目标宿主已启动并加载了本 profile 的插件；多宿主时加 `--host-pid <PID>`；非 Windows 不提供进程核对，改看 MCP 管理器。 |
| `--per-session` 后启动变慢或没有浏览器工具 | 会话隔离需要宿主提供 Loader，并为每个新 Agent 单独启动一个 MCP 客户端和 Chrome，首次启动更慢；确认配置已加 `--isolated`，并查看宿主日志中的会话客户端提示。 |
| 工具超时或取消后页面状态不确定 | 超时只是发送取消信号，不能保证 Chrome 已停止工作；重试前检查页面与日志，确认没有重复写入。 |

## 仓库结构与开发

```text
cordis.patch.yml              默认 bundle 行（日常预设 + 精确固定版本）
presets/                      完整用户层覆盖：daily / privacy-first / headless-automation / local-project
index.js                      DSH 插件入口：配置校验、审批、超时与会话隔离挂载
client.js                     原生设置客户端（免构建 React 工厂）：三个可热更新字段
scripts/lib/upstream.mjs      固定版本常量与真实 stdio MCP 握手客户端
scripts/lib/presets.mjs       预设渲染与完整覆盖校验（CLI 与设置页共用）
scripts/lib/profile.mjs       profile 读取、写入、备份与并发变更保护
scripts/lib/lifecycle.mjs     逐 Agent 客户端挂载、首次连接等待与超时取消
scripts/lib/trace.mjs         调用链诊断：分阶段计时、JSONL 追加与轮转
scripts/lib/diagnostics.mjs   profile 配置与运行进程核对
scripts/lib/processes.mjs     Windows 进程树收集与匹配
scripts/lib/settings-server.mjs  本地设置服务（令牌、预览、写入）
scripts/generate-tools.mjs    生成 docs/tools.json、docs/tools.md、README 工具区块（--check 只比对）
scripts/preset.mjs            只读渲染完整覆盖；--apply 写入；--per-session 等选项
scripts/settings.mjs          启动本地设置页
scripts/doctor.mjs            环境、配置与进程诊断
scripts/diagnostics-report.mjs 读取诊断 JSONL 并汇总连接与调用阶段耗时
scripts/upgrade-upstream.mjs  显式候选版本号替换，供人工与升级 PR 工作流使用
scripts/install.mjs           本地链接安装 / 检查 / 卸载
scripts/ui/                   设置页静态资源
tests/                        离线不变量与运行时测试；升级工作流与 CI 见 .github/workflows/
docs/                         自动生成的工具快照、可读描述与实机联调清单
docs/diagnostics.md           调用链诊断的字段、判读与隐私边界
docs/benchmark.md             本地测试页 8 轮对照评测的方法、数据与局限
LICENSE                       MIT 许可证（Copyright (c) 2026 YuziSka, Nauchnyy-urod）
```

开发提示：本地链接安装后，改 `cordis.patch.yml` 需重启宿主；用户层覆盖优先于 bundle 默认；通过原生设置保存的 `.volatile()` 字段除外，它们在宿主存活期间热更新。原生客户端依赖 `dsh-client-ui-settings` 与 `dsh-client-ui-plugin-manager`，仅在 DSH 0.4.1 起的原生设置界面中渲染，旧宿主不会展示该表单、但插件其余能力不受影响。`npm test` 不需要浏览器，`npm run tools:check` 只握手不启动浏览器；真实浏览器验收需本机 Chrome，本仓库不把手动验收伪装成全自动覆盖。

## 许可证

[MIT](LICENSE) © 2026 YuziSka、Nauchnyy-urod

本插件最初源自 [yuzi-ska/DSH-Chrome-devtools](https://github.com/yuzi-ska/DSH-Chrome-devtools)（作者 YuziSka）；v0.2.0 起由 Nauchnyy-urod 大幅重写并扩展。

## 参考

- [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp)：上游服务器、README/CLI 文档与支持声明（以固定版本 npm 包实际内容为准）。
- [deepseek-ai/deepseek-harness — packages/mcp/mcp-client](https://github.com/deepseek-ai/deepseek-harness/tree/main/packages/mcp/mcp-client)：DSH 的 MCP 客户端桥。
- [deepseek-ai/deepseek-harness — packages/bundle](https://github.com/deepseek-ai/deepseek-harness/tree/main/packages/bundle) 与 [plugin CLI](https://github.com/deepseek-ai/deepseek-harness/blob/main/apps/cli/src/plugin.ts)：bundle 插件与 profile 管理。
