# 调用链诊断（diagnostics）

DSH 0.4.1 默认以 PTC（`run_code`）模式运行，模型在程序里直接调用 `tools["mcp__chrome-devtools__list_pages"]({})`。这类调用若在进入宿主工具管线前就失败（例如属性名写错，或冷启动窗口内工具尚未注册），宿主通常不会产生对应的工具事件；本插件也无法看到模型内部的推理与选词。诊断功能只回答插件能观测到的部分：**MCP 何时就绪、Chrome 工具调用停在哪一阶段、各阶段各花了多久**。

## 配置

| 配置项 | 默认 | 说明 |
|---|---|---|
| `diagnostics` | `true` | 是否记录调用链元数据。设为 `false` 可完全关闭。 |
| `diagnosticsFile` | `''` | 为空时写入 `<DSH_HOME 或 ~/.dsh>/chrome-toolkit/diagnostics.jsonl`；填写非空路径则写到该绝对/相对路径。测试或临时排查建议显式指定路径。 |

建议在用户层 profile 的 `mcp-chrome-devtools` 覆盖条目里设置（与其它 `config` 字段一样是整块覆盖）：

```yaml
        diagnostics: true
        diagnosticsFile: 'E:/tmp/chrome-diag.jsonl'
```

文件为追加写入的 JSONL，每行一个记录，带版本号 `v: 1`。超过 4 MB 时当前文件轮转为 `.1`，只保留一份历史。写入失败（权限、磁盘等）只警告一次，后续静默，**绝不阻断或拖慢工具调用**。

## 记录了什么，没记录什么

| 字段类 | 内容 |
|---|---|
| 连接事件 `t: "conn"` | `server`、`phase`（`register`、`connecting`、`connected`、`reconnecting`、`failed` 等）、`sinceRegisterMs`、`attempt`/`maxAttempts`/`toolCount`/`reason`（宿主提供时）、`mode`（`shared`/`per-agent`，注册时）；逐会话隔离模式还有 `per-agent-connect`、`per-agent-ready`、`per-agent-error`、`per-agent-dispose` 及 `ms`。逐会话重连在 DSH 0.4.1-alpha.1 下由 `dsh-mcp-client` 内部处理，未上报到插件的 `mcp-manager/status`，诊断文件不会出现单独的逐会话重连事件。 |
| Chrome 工具调用 `t: "tool"` | `seq`、`tool`、`server`、`gate`（`exempt`/`approval`/`policy` 等）、`decision`（`allowed`/`denied`/`downstream-*`）、`outcome`（`ok`/`error`）、`approvalOutcome`（如 `allowed-once`/`rejected`/`unavailable`/`cancelled`）、`timedOut`（插件 `toolCallTimeoutMs` 预算超时）、`cancelled`（调用方/PTC 外层取消；与 `timedOut` 区分）、`totalMs`、`approvalMs`、`dispatchMs`、`postMs`、`policyMs`、`coldStart`。 |
| 其它工具 `t: "other"` | `tool`、`ms`、`outcome`、`pendingServers`（开始执行时尚未就绪的服务器列表）。用于观察 `run_code` 是否在 MCP 就绪前开始。 |

**不记录**：工具参数、脚本源码、URL、页面内容、Cookie/请求头、工具返回结果、模型输出、Agent 会话 ID。默认文件只含工具名与耗时元数据。

## 各阶段怎么算

以宿主 `tools/pre-execute`、`tools/execute`、`tools/result` 三个事件共享的同一调用对象为锚点（`tools/result` 在放行、拒绝、取消、异常时都会到达）：

- `totalMs`：从插件在 `tools/pre-execute` 首次看到该调用，到 `tools/result` 结束。
- `approvalMs`：插件 `approval.request(...)` 的等待时间；免审或策略直接拒绝时为 0。
- `dispatchMs`：进入插件 `tools/execute` 到 `next()` 返回；包含浏览器执行与 MCP 传输，二者目前无法在插件层进一步拆分，因此报告里标为“浏览器执行(含 MCP 传输)”。
- `postMs`：`next()` 返回之后到 `tools/result` 到达的宿主收尾时间。
- `policyMs`：`totalMs − approvalMs − dispatchMs − postMs`，是插件自身策略分类、排队等待（含被拒/取消/超时未派发）的残余时间。
- `coldStart`：调用开始时，该服务器尚未首次 `connected`（共享模式），或首个 `per-agent-ready` 尚未出现（隔离模式）。**注意**：PTC 在模型步骤开始时固定工具清单，若步骤在就绪前开始、`run_code` 本身在就绪后才执行，`coldStart` 仍可能是 `false`；`other.pendingServers` 是更直接的窗口指示。

## 判读流程

运行报告（默认读 `diagnosticsFile` 或 `<DSH_HOME 或 ~/.dsh>/chrome-toolkit/diagnostics.jsonl`）：

```bash
npm run diagnostics
node scripts/diagnostics-report.mjs --file "%USERPROFILE%/.dsh/chrome-toolkit/diagnostics.jsonl" --limit 20
node scripts/diagnostics-report.mjs --json     # 机器可读摘要
```

报告分三节：一、MCP 连接（首次就绪毫秒数、模式、状态序列）；二、最近 N 条 Chrome 工具调用的决策、结果与分阶段耗时，以及已派发调用的阶段均值；三、判读提示。

| 观测到的形态 | 说明与下一步 |
|---|---|
| 只有 `other`、Chrome 工具零调用，且模型报错里是 `tools.mcp__chrome-devtools__xxx is not a function` 或 `undefined` | 模型程序内属性访问失败（点号写法会把带连字符的名字解析成减法；或该名称不在步骤固定清单里）。诊断文件里不会出现 `tool` 记录，报告会提示“未进入 Chrome 工具执行”。检查模型脚本写法与工具是否已注册。 |
| 只有 `other`、Chrome 工具零调用，且模型没有提及 Chrome 工具 | 模型没有选择 Chrome，属于模型决策层，插件与宿主工具管线均未被触发。 |
| `tool` 记录有 `coldStart: true` 或 `other.pendingServers` 含该服务器，且报错指向工具不存在/未注册 | 冷启动窗口：MCP 连接或工具同步尚未完成。共享模式下插件现在会等首次连接尝试结束再完成激活；若连接失败进入重连，则需看 `conn` 状态与宿主日志。 |
| `cancelled: true` | 调用方（常见为 `run_code` 的 `timeoutMs` 外层预算或宿主会话取消）发出取消信号，Chrome 工具以 `error` 结算，`totalMs` 通常接近外层预算；这不代表浏览器后台任务已结束，预算超时只看 `timedOut: true`。 |
| `decision: "denied"`、`dispatchMs: null`、`approvalOutcome: "unavailable"` | 调用停在审批闸门：没有审批通道（如 headless 或审批策略 `never`），或审批被拒；Chrome 完全未收到调用，页面不变。 |
| `approvalOutcome: "rejected"` / `"cancelled"` | 审批人拒绝或取消，未派发。 |
| `approvalMs` 占比大、`dispatchMs` 小 | 时间主要花在等待人机审批。 |
| `dispatchMs` 占比大、`approvalMs` 小 | 时间花在浏览器执行与 MCP 传输：慢页面、长追踪、等待条件、或 Chrome 启动。可先用 `--headless --isolated` 排除窗口/资料因素。 |
| `timedOut: true` | 达到 `toolCallTimeoutMs`，插件已发出取消信号；浏览器后台任务可能仍在运行，重试前检查页面。 |
| `other.outcome: "ok"` 但 Chrome 调用失败 | `run_code` 在程序内捕获了 Chrome 工具异常，外层工具仍算成功；需结合模型输出/脚本内容判断，诊断文件不记录脚本。 |

## 限制

- 插件看不到模型内部推理、token 选择，也看不到不经过宿主工具管线的 JS 层失败（属性名写错、工具尚未注册、模型自行的条件分支）。`run_code` 的 `other` 记录只表示宿主外层工具调用开始与结束。
- PTC 步骤在 `connected` 之前就已固定工具清单时，即使该步骤内的 `run_code` 调用发生在连接之后，其中的 Chrome 工具仍可能不可用；因此共享模式现在让插件激活等待首次连接尝试结束，从源头避免首个步骤在工具注册前开始。
- `dispatchMs` 含浏览器执行与 MCP 传输，当前无法再细分；`policyMs` 是差值，不是独立计时器。
- 诊断记录为本地明文 JSONL；其中不含参数与结果，但包含工具名与时间。共享机器上注意文件权限，排查完可删除或设置 `diagnostics: false`。
