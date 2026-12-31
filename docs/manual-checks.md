# Chrome 插件联调清单

以下为待执行的实机检查。请使用独立 DSH 测试 profile、无敏感内容的本地页面和测试文件。示例中的 `qa` 代表已安装工作副本的测试 profile。仅运行 `npm test` 不会启动 DSH 或 Chrome。

## 1. 配置与进程归属

1. 运行 `npm run settings -- --profile qa`，用终端给出的临时链接打开设置页，核对目标 profile 和版本。不要分享临时链接。
2. 选择严格隐私，预览后核对四个基线参数、隔离、无头和禁求值参数。首次写入检查原始文件备份，第二次覆盖应要求勾选确认。预览后在外部修改 patch，再点写入应被拒绝。
3. 重启测试宿主，同时保留另一个 profile 与 Codex。在 Windows 运行 `npm run doctor -- --profile qa`。检查只显示目标进程，npx 与底层 server 只计一次。多宿主可追加 `--host-pid <目标宿主PID>`。参数不符时退出码为 1，信息不全时显示未知，不能据此判定已连接。
4. `npm run doctor -- --profile qa --probe` 为独立握手，不能证明宿主已重载。检查真实工具列表和管理器状态。终端按 Ctrl+C 关闭设置服务。

## 2. 审批与按需加载

使用有人机审批通道的会话，请求对本地测试页执行两次相同的导航。检查审批展示的目标源，不应出现 URL 密码、查询串、脚本或表单内容。首次允许后仅当前调用成功，第二次应重新询问，拒绝后页面不变。再分别测试无通道、取消和审批超时。

用 `node scripts/preset.mjs privacy-first --on-demand --deny upload_file` 预览。按需模式初始仅有加载器。加载后检查普通检查工具仍需批准，上传始终拒绝。按相同步骤比较标准模式、slim、light、memory、mock 的工具数和加载时间，可用 `--probe` 记录工具 JSON 字符数。字符数不等于实际模型 token 用量。

## 3. 会话隔离（实验）

```sh
node scripts/preset.mjs privacy-first --per-session --apply qa
```

若已有同 id 配置，先预览并确认是否需要 `--replace`。重启测试宿主后分别创建两个新 Agent，查看两个独立 MCP 进程。打开同源测试页，在 A 中设置测试 Cookie 或新增标签，确认 B 不可见。释放 A 的 Agent，验证对应 MCP 退出且 B 仍可用。重开 A 应使用新资料。关闭标签页不一定会释放 Agent。

该模式由 Agent 作用域直接挂载客户端，不会在全局 MCP 管理器中注册一条共享服务。所有会话沿用同一份显式目录授权和系统临时目录，不能据此推断上传根、下载目录或 OS 文件权限已隔离。首次联调时建议不传 workspace。

## 4. 超时、取消与恢复

用共享模式测试。设置 5 秒调用预算，调用等待不存在文本的工具并设置更长的工具内部等待时间。检查超时日志和取消信号，再测试主动取消。检查页面队列及后续操作，确认无重复写入后再重试。对于未响应取消的上游，不能把停止等待当作浏览器任务已结束。

验证短暂断连后重连状态、尝试次数、失败状态和管理器重启。仅对测试实例执行故障注入。恢复后重新核对审批是否生效。

## 5. 原生设置与配置热更新

仅使用已安装当前工作副本的独立测试 profile（如 `qa-web`），不要修改日常 `desktop` profile。重启测试宿主后进入「插件」→ `dsh-chrome-toolkit` →「设置」，确认三个控件渲染及当前值。修改单次调用预算并保存，检查目标 profile 的 `cordis.patch.yml` 已写回且其它启动参数保持原样；再在表单中设置禁止工具与审批策略。后续 Chrome 调用应立即受新策略约束（被禁止工具不进入浏览器，`deny` 下需审批工具被拒、免审批只读工具仍放行）；正在执行的调用保留原超时定时器，不被之后保存的预算改写。原生设置只覆盖这三个可热更新字段，其他字段仍需 `scripts/preset.mjs` 或 profile 补丁并重启；独立设置服务的令牌、预览、确认勾选、备份与并发修改拒绝流程继续按第 1 节检查。

## 6. 调用链诊断

在测试实例配置中显式指定 `diagnosticsFile`（例如工作区外的临时目录），避免污染默认诊断文件；也可临时设 `diagnostics: false` 确认不再写入。分别执行：免审批的 `list_pages`；被策略拒绝的调用；`denyTools` 放行前的审批等待；较慢的浏览器操作（如短预算 `wait_for` 触发超时）；以及模型只运行 `run_code` 而未调用 Chrome 的一步。运行 `npm run diagnostics`（或 `node scripts/diagnostics-report.mjs --file <路径> --json`），核对 `conn` 首次就绪时间与状态序列、`tool` 的 `gate`/`decision`/`outcome`/`approvalOutcome`/`timedOut`、分阶段 `approvalMs`/`dispatchMs`/`postMs`/`policyMs`、以及 `other.pendingServers`。确认记录中无参数、脚本、URL、页面内容、Cookie 或模型输出；删除临时诊断文件后确认工具调用不受影响。注意 `dispatchMs` 合并浏览器执行与 MCP 传输，`policyMs` 是差值而非独立计时器。

## 7. 原有浏览器回归

运行 `npm run test:browser` 验证本地导航、快照、截图、trace、上传和目录越界拒绝。它使用独立无头 Chrome，不能替代上述 DSH 联调。恢复测试配置时先检查备份后是否有其他插件写入，避免整文件回滚覆盖新变更。
