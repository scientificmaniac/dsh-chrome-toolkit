# dsh-chrome-toolkit — Chrome DevTools for DeepSeek Harness

[中文](README.md) | English

Give DeepSeek Harness (DSH) agents control over a real Chrome browser via [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp): navigation, clicking, typing, screenshots, accessible/DOM snapshots, console and network inspection, performance traces, and more.

This repository root is itself a DSH bundle plugin: `package.json` declares `dsh.bundle`, and `cordis.patch.yml` is a host-plane patch with a `dsh-chrome-toolkit` row registered through the MCP manager. **This release pins `chrome-devtools-mcp@1.17.0`; it no longer follows a floating version.**

> [!IMPORTANT]
> **The default is everyday debugging in trusted sessions: not unrestricted disk access, not anonymous browsing and not a sandbox.** Browser tools can expose page content, cookies, requests and logged-in state, and return page data into model context and session logs. No project directory is granted by default. To read or write project files, a user must explicitly approve directories with `--workspace`.

## What's new in 0.3.0

- **Local settings page**: `npm run settings -- --profile desktop` starts a temporary settings server bound to `127.0.0.1` only; the terminal prints a one-time-token link (do not share it; press Ctrl+C to stop, and it exits after 15 idle minutes). The page only reads and previews the target profile's instances by default; click "Preview changes" then "Back up and write". Replacing an instance requires a confirmation checkbox, and the existing patch is backed up before writing. If the patch changed after preview, the token expired, or the request is replayed, the write is rejected. Replacing overwrites the target instance's entire `config`, including hand-written options.
- **More accurate diagnostics**: `npm run doctor -- --profile desktop` on Windows filters MCP processes by DSH host process ancestry for the target profile, distinguishes the npx wrapper from the real server, and checks the upstream version and full launch flags; add `--host-pid <PID>` to narrow to one host. `match` only means on-disk config and process arguments agree; connection state still comes from DSH's MCP manager. `unknown` is not a failure or a connected signal. Non-Windows platforms do not provide process checks.
- **Per-session isolation (experimental)**: `node scripts/preset.mjs privacy-first --per-session` (or the settings-page checkbox) mounts a separate isolated MCP client for each new Agent, reclaimed with the Agent and bypassing the global MCP manager, and forces `--isolated`. Startup cost increases; Agents no longer share tabs or login state, but explicitly granted directories and the OS temp directory remain shared. The default stays in instance mode.
- **Safer approvals and timeouts**: approval prompts show only page ID, URL origin (scheme/host/port), file count and whether a specific path is written — never scripts, form input, credentials, query strings or full paths. Approval-service errors deny execution. A call timeout sends a cancellation signal down the DSH call chain and waits for the real call to settle; cancellation is cooperative and cannot guarantee Chrome has stopped, so check the page before retrying.
- **License**: released under the MIT License, copyright YuziSka and Nauchnyy-urod. The plugin originated from [yuzi-ska/DSH-Chrome-devtools](https://github.com/yuzi-ska/DSH-Chrome-devtools) and was substantially rewritten by Nauchnyy-urod since v0.2.0. See [LICENSE](LICENSE).

See the [manual integration checklist](docs/manual-checks.md) for hands-on steps; `npm test` only runs offline tests and does not start DSH or Chrome.

## What's new in 0.4.0: DSH 0.4.1 compatibility, call-chain diagnostics and native settings

- **Verified on Desktop `0.4.1-alpha.1`** (previously `0.4.0-alpha.1`): the desktop main session and a subagent both see 38 `mcp__chrome-devtools__*` tools and call them successfully under the default PTC (`run_code`) mode. The headless template does not include `mcpManager`; a test profile must enable `credentials` and insert `mcp-manager` for the plugin to activate.
- **Cold-start race fixed**: in 0.4.1 a PTC model step could begin before the first MCP connection finished, so `tools` lacked the Chrome tools on that step. Shared mode now waits for this instance's initial connection attempt to settle before plugin activation completes (connected, reconnecting and failed all release immediately; old managers without `list()` skip the wait).
- **Approvals**: verified that in headless with no approval channel (`--approval-policy ask`, `danger-full-access`) `navigate_page` is denied at the plugin gate with `Chrome 操作未获批准` and never reaches the browser. In addition, an isolated test profile with a test-only `approval/request` responder returning `allowed-once` exercised `fill`, `fill_form`, `click` and `new_page` through the real approval service to complete page operations. Manual clicks on human approval cards remain a checklist item.
- **Diagnostics**: new `diagnostics` (default `true`) and `diagnosticsFile` options record per-call decision gate, approval wait, dispatch (browser execution plus MCP transport), host post-processing and policy residue, plus MCP readiness state transitions. Parameters, scripts, URLs, page content and model output are never recorded; write failures never affect tool calls. Run `npm run diagnostics` for a report. See [call-chain diagnostics](docs/diagnostics.md) (Chinese) for fields, interpretation and limits.

- **Live A/B benchmark**: on the same DSH 0.4.1 and model with a locally validated test page, 8 runs per arm gave old v0.2.0 7/8 and the new v0.4.0 8/8; mean successful-run latency was about 23.47 s vs 23.32 s. Every error was a model omission of `pageId`; the single failure was the old arm stopping early after its own invalid call, so the difference is not evidence of plugin reliability, and the sample cannot establish a speedup. See [live benchmark](docs/benchmark.md) (Chinese) for method and breakdown.
- **Native settings (first step)**: DSH 0.4.1's Plugins → `dsh-chrome-toolkit` → Settings renders a native form for three `.volatile()` fields: approval `policy` (`ask`/`deny`), per-call budget `toolCallTimeoutMs` (positive integer milliseconds) and always-denied tools `denyTools`. Saving writes the target profile's patch and immediately constrains later calls; in-flight calls keep their original timeout budget, and newly changed policy does not retroactively alter an already-approved call. Other fields (launch flags, instance name, isolation, diagnostics path, etc.) stay non-volatile and still need a profile patch or `scripts/preset.mjs` plus a host restart. The native form does not replace the standalone settings server's token access, preview, confirmation checkbox and backup flow.

## Quick start

Requires DSH mcpManager and tools; latest hands-on verification is Desktop `0.4.1-alpha.1`. The manager owns status and recovery. Sensitive actions and on-demand calls require one-shot DSH approval; 0.4.1 Auto mode may review approvals per model reply, but policy `never` or a missing approval channel always denies and the plugin does not bypass host approval. Timed-out tasks may continue. Extra instances are isolated but shared across sessions. Only preset flags are accepted. Custom upstream browser flags below are for reference.

Preview by default. Add `--apply desktop` to back up and write, plus `--replace` for an existing entry. Restart the host.

```bash
npm run settings -- --profile desktop          # local settings page; prints a temporary link
npm run doctor -- --profile desktop --probe
npm run diagnostics                          # summarize call-chain diagnostics as per-stage timings
node scripts/preset.mjs --help
node scripts/preset.mjs privacy-first --instance audit --on-demand --idle 30m --timeout-ms 300000
npm run test:browser
```

In DSH 0.4.1 Web/Desktop, open Plugins → `dsh-chrome-toolkit` → Settings to change the approval policy, call budget and denied-tool list. The standalone settings server remains available for previewing, backing up and writing the remaining fields.

## Default safety and privacy baseline

The shipped `cordis.patch.yml` is equivalent to the [daily debugging preset](presets/daily-debug.yml):

| Setting | Default | Meaning and limits |
|---|---|---|
| Upstream version | `chrome-devtools-mcp@1.17.0` | npx resolves this exact version each time. No global install step; the first run needs network access and fills the npx cache. |
| Telemetry | `--no-usage-statistics`, `--no-performance-crux` | Disables MCP Google usage statistics and stops performance traces sending page URLs to the CrUX API. This does not promise to disable Chrome's own activity. |
| Update checks | `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1` | Set in the MCP row's `env`; upgrades happen through explicit pull requests. |
| Network headers | `--redactNetworkHeaders` | **Redacts only some sensitive request/response headers.** It does not redact bodies, URLs, or all sensitive data. To inspect raw auth headers, opt in explicitly for a trusted advanced-debugging scenario. |
| Page JS evaluation | Allowed by default; removable | `--no-javascript-evaluation` disables `evaluate_script`, `set_logpoints`, slim evaluate and `navigate_page.initScript`, and rejects `javascript:`, `data:` and `vbscript:` navigation. It is **not a JS sandbox**: page scripts and scripts triggered by clicks or typing still run. This repository's presets do not enable `--experimentalDevtools`: upstream documents that it exposes the DevTools UI to input tools, which can evaluate through the Console and is **not** restricted by `--no-javascript-evaluation`. |
| Local file navigation | `--no-file-navigations` | Rejects `file:` URLs (and `view-source:` targeting them) initiated by MCP `new_page`, `navigate_page`, slim navigate, `install_pwa` and `launch_pwa`. It does not stop other ways of reading files and is not an OS sandbox. |
| Visibility / isolation | Headed and **not** isolated by default | Launches a visible Chrome using a dedicated persistent debugging profile, so logins may survive restarts. It is not your everyday Chrome profile. Choose the isolated preset for strict scenarios. |
| Directory grants | **No `--workspace`** | MCP file tools default to the OS temporary directory only; no project, home directory or whole disk is granted. See below to grant a directory. |

Privacy controls involve trade-offs: some tasks need a retained login or evaluation, others do not. Do not treat one configuration as the right default for every debugging task. These flags govern the `chrome-devtools-mcp` server only. They do not prevent target websites from receiving browser requests, nor prevent Chrome from reaching networks or local services.

## Presets: choose by task

Every preset file is a **complete user-layer override entry**, not an `args` fragment to append. Select one override at a time.

| Preset | Intended use | Visibility / persistence | JS evaluation | `file:` navigation | Network headers | Default directories |
|---|---|---|---|---|---|---|
| [daily-debug.yml](presets/daily-debug.yml) | Trusted everyday debugging; same as bundle default | Headed, dedicated persistent profile | Allowed | Blocked | Redacted | Temp only |
| [privacy-first.yml](presets/privacy-first.yml) | No retained login state; no direct model evaluation needed | `--headless --isolated` | **Entry points disabled** | Blocked | Redacted | Temp only |
| [headless-automation.yml](presets/headless-automation.yml) | Headless automation that still needs `evaluate_script` | `--headless --isolated` | Allowed | Blocked | Redacted | Temp only |
| [local-project.yml](presets/local-project.yml) + script | Confirmed local projects, including local HTML file navigation | Headed, dedicated persistent profile | Allowed | Allowed | Redacted | Confirmed workspaces (repeatable) |

All share the baseline: exact pinned version, telemetry and update checks off, and `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1`. With `privacy-first`, the real `tools/list` returns **36** tools (`evaluate_script` and `set_logpoints` are not registered); the default and other presets return **38**.

- **`--isolated`** creates a fresh temporary Chrome profile for that server process and cleans it up on close; previous logins are not retained. It **does not isolate different DSH sessions inside one server process**, which still share one browser. Headless only hides the window; it is not an invisibility or anti-detection guarantee.
- **`--redactNetworkHeaders`** stays enabled even in the strict preset. If you truly need raw auth headers, remove it only in an advanced scenario that you explicitly approve and audit; do not silently drop it from a team default.
- **`--headless`** is useful for automation/CI, but some sites behave differently or apply bot defences. Switch to a headed preset when rendering differs.
- Do not enable the deprecated `--allow-unrestricted-paths` as a “fix”. It is equivalent to granting the whole filesystem root to MCP file tools.

### Override the default in the correct user profile

**Do not edit the installed package cache, `node_modules`, the bundle's own `cordis.patch.yml`, or the npx cache for personal settings.** The DSH user-profile patch layer replaces the bundle's whole `config` for the same `id: mcp-chrome-devtools`:

1. Find the profile you actually launch (for example `desktop` or `web`). Its user-layer file is `%USERPROFILE%\.dsh\profiles\<profile>\cordis.patch.yml` on Windows, or `~/.dsh/profiles/<profile>/cordis.patch.yml` on macOS/Linux (under `DSH_HOME` if set).
2. Put the **entire entry** of the chosen preset (from `- id: mcp-chrome-devtools` through `failOnStartupError: false`, including `env`) into that user-layer file. Replace an existing override for this id rather than stacking contradictory ones. Do not copy only `args`: a same-id `config` is replaced as a whole, and omitted fields fall back to unsafe defaults.
3. Restart the DSH host. New bundle rows and user-layer settings are composed at startup; hot reload does not guarantee replacing the server already launched in this process. After restart, inspect the effective startup arguments/logs before invoking tools.

You can append the preset to the user-layer file after checking your existing contents and keeping a backup:

```powershell
# Windows PowerShell; adjust the profile name and DSH_HOME as needed.
$userPatch = Join-Path $env:USERPROFILE '.dsh\profiles\desktop\cordis.patch.yml'
Get-Content .\presets\privacy-first.yml | Add-Content -Path $userPatch -Encoding utf8
# Restart the DSH host.
```

```bash
# macOS / Linux
cat presets/privacy-first.yml >> "$HOME/.dsh/profiles/desktop/cordis.patch.yml"
# Restart the DSH host.
```

The user layer is a top-level YAML list. Preset files already begin with `- id:`. **Do not** indent the whole preset beneath `- insert:` in `cordis.patch.yml`. To restore the default, remove the same-id user-layer override and restart (or replace it with the daily preset).

### Restore project-file access with an explicitly approved `--workspace`

Upstream `--workspace=<directory>` (repeatable) adds that directory to the MCP file tools' allowed roots. This plugin **does not** grant any path by default. A user must explicitly approve which directory is allowed; do not start by granting a whole disk, the home directory, or unrelated projects.

Use the repository's read-only renderer to produce a complete override:

```bash
npm ci
# Preview first if desired. Use concrete directories approved by the user; repeat --workspace as needed.
node scripts/preset.mjs local-project --workspace "D:\work\my-web-app" > my-local-project.yml
# Review my-local-project.yml: it contains the complete config and --workspace=<canonical absolute path>.
# Replace the complete same-id entry in your user-layer cordis.patch.yml, then restart the host.
```

- `local-project` **requires** at least one `--workspace`. The script checks that each path is a directory, canonicalizes it, and rejects filesystem roots such as `C:\` or `/`.
- You can also add roots to another preset, for example `node scripts/preset.mjs headless-automation --workspace "D:\work\app"`, so headless automation can save screenshots/snapshots there or upload from there while retaining headless, isolation, redaction and blocked `file:` navigation.
- Upstream always includes the OS temporary directory as an allowed root. Explicit `--workspace` entries are **added** to it, not substituted for it. Thus this is not a read-only-project permission model: MCP can still read/write automatic outputs in the system temp directory. The script never edits DSH configuration; it only prints YAML to stdout.
- `--workspace` constrains **only MCP's own file arguments** such as `upload_file`, explicit screenshot/snapshot/trace/heap/report paths, script source/output paths, and file navigation when allowed. It is not an OS or browser sandbox: Chrome networking, cookies, caches, its normal download directory, and what already-open pages do are not restricted by this directory allowlist. Use it only with trusted sessions and projects.

### Dedicated persistent profile and how to override it

The default headed mode starts chrome-devtools-mcp's **dedicated debugging profile**, normally `.cache/chrome-devtools-mcp/chrome-profile` under the current user's home directory (on Windows too, `%USERPROFILE%\.cache\...`, not `%LOCALAPPDATA%\Google\Chrome\User Data`). It retains sessions you sign in to across restarts, which also means the debugging profile contains sensitive data: protect it like a browser profile and clean it up deliberately. Do not open the same `--user-data-dir` from another process at the same time.

To use another **empty, dedicated** directory, add `--user-data-dir <dedicated-directory>` to the upstream arguments (or supply it when manually launching Chrome and attach with `--browserUrl`). Do not point it at your active everyday Chrome profile, and do not overwrite a profile still in use by Chrome. Attach modes such as `--browserUrl http://127.0.0.1:9222` connect to a browser you may already have launched; they do not magically override its data directory, and that browser may already hold real logins. Use them only when you explicitly intend to debug that instance. For strict temporary state use `--isolated`: each server process starts with fresh temporary data and cleans it up on close.

## File boundary, temporary directories and automatic artifacts

> [!WARNING]
> **No project directory is permitted by default.** Without explicit `--workspace`, only the system temporary directory (`os.tmpdir()`; on Windows usually the user's `%TEMP%` directory) is allowed. After explicit grants, allowed roots = your directories **plus** the system temp directory. This path policy governs MCP file tools only. It does not make data stay local: screenshots, text, source code and reports you read still enter model context and session logs.

| Tool / behavior | Where it reads or writes by default | Restrictions and cautions |
|---|---|---|
| `upload_file` | **Reads only existing files under allowed roots** and supplies paths to the current page's file input | Not arbitrary filesystem upload, nor a clipboard read. Without `--workspace`, project files cannot be uploaded. Have the user approve the directory and add `--workspace`, or place the file in an allowed temp directory. The uploaded content is sent to the current page. Relative or traversing paths do not bypass the root check. |
| `take_screenshot` without `filePath` | Screenshots below `2,000,000` bytes are generally returned inline as the tool result, **not written to disk**; they still enter model context/logs | Smaller images are not automatically insensitive; a screenshot can contain everything visible on the page. |
| `take_screenshot` without `filePath`, large image | At or above the `2,000,000`-byte threshold it is saved automatically under `os.tmpdir()/chrome-devtools-mcp-*/screenshot.<png\|jpeg\|webp>` | The directory is a random temporary subdirectory; its path is returned to the model. It is not automatically cleaned or automatically sent. |
| `take_screenshot` with explicit `filePath` | Writes to that path inside allowed roots; a missing image extension is added from the format | Outside allowed roots is rejected. Grant a project output directory first when needed. |
| `screencast_start` | Without `filePath`, records automatically to `os.tmpdir()/chrome-devtools-mcp-*/screencast.mp4` | The automatic temp directory is cleaned up if startup fails. Explicit paths must be in allowed roots and get `.mp4` appended. Recordings can be large and contain sensitive pages. |
| `lighthouse_audit` | **A complete report is always written to disk.** Without `outputDirPath`, automatic files `os.tmpdir()/chrome-devtools-mcp-*/report.json` and `report.html` are created according to requested formats | Explicit `outputDirPath` must be in allowed roots. The conversation usually receives a condensed summary/failing items; the complete report is on disk and its path is returned to the model. Reports can contain full URLs, DOM and network information. |
| `performance_stop_trace` | Without `filePath`, the raw trace is **parsed in memory only**, with no automatic disk file; the summary enters the conversation | Only an explicit `filePath` in allowed roots saves the raw trace: `.gz` means gzip, otherwise JSON. Raw traces can still contain URLs, scripts and page data. |
| `take_heapsnapshot` | `filePath` is **required**, must be under allowed roots and gets `.heapsnapshot` appended | It does not write automatically to the temp directory. Heap snapshots can contain credentials or user data resident in page memory. |
| `take_snapshot`, `evaluate_script`, etc. | Without an explicit output path, results are returned inline into the tool response/context/logs | Output parameters such as `filePath`, network request/response dump paths on `get_network_request`, and script input `sourcePath` are also constrained by allowed roots. |

The upstream creates automatic directories with random suffixes. Tool results give the model their paths, but large files are not automatically pasted into the conversation or automatically erased. They may remain in your temp directory, may be removed by OS cleanup policies, and may be read by other sessions sharing the server. Remove artifacts you no longer need after a task. On Windows the actual temp root comes from `[System.IO.Path]::GetTempPath()` / `TEMP`; do not hardcode a particular username.

## Shared browser, privacy and other risks

- This row lives in the host composition. Every agent and child agent under that profile sees `mcp__chrome-devtools__*`.
- One profile has one resident MCP server and browser process. **All sessions share tabs, cookies, logged-in state, console, network activity and control buffers.** One session can act on another session's pages. Expect parallel agents to navigate/steal focus and read each other's data. `--isolated` isolates server processes, not sessions within one process. Use separate DSH profiles or independent instances in different trust domains, each with its own pinned version; do not let untrusted tasks share a debugging browser signed in to important accounts.
- The default headed window is visible and can expose content to screen recording or onlookers. Headless is neither invisible nor anonymous.
- DOMs, screenshots, JS return values, console output, request/response headers and bodies, performance summaries and Lighthouse reports can enter model context and session records. `--redactNetworkHeaders` redacts only some headers; it does not redact bodies, cookie contents or every credential, nor replace least privilege and prompt cleanup.
- Browser capability is close to a high-privilege user action: it can reach intranet/local services, change data and make requests. Turning off usage statistics does not change that. Neither `--no-file-navigations` nor `--workspace` is a complete sandbox. Let only trusted agents debug trusted pages, and follow applicable site and organizational security policies.
- `dsh-mcp-client` reconnects crashed servers for availability. After repeated failures the tools are unregistered; restart the host when needed.

## Auto-generated tool inventory

`npm run tools:generate` produces the block below from the pinned upstream server's real MCP `initialize` + `tools/list` handshake under the default privacy baseline (without launching a browser). CI's `npm run tools:check` compares runtime inventory with the committed [machine snapshot](docs/tools.json), [readable inventory](docs/tools.md) and both READMEs. Added/removed tools or changed descriptions fail the check rather than drifting silently. Do not hand-edit between the markers.

<!-- TOOLS:START -->
<!-- AUTO-GENERATED by scripts/generate-tools.mjs from the real MCP tools/list of the pinned version; do not edit this block. -->

Pinned `chrome-devtools-mcp@1.17.0`: the real `tools/list` returns **38** tools (grouped from upstream `annotations.category`).

| Upstream category | Count | Tools (registered with the `mcp__chrome-devtools__` prefix) |
|---|---:|---|
| `debugging` | 14 | `evaluate_script` · `get_console_message` · `get_css_styles` · `get_devtools_comments` · `lighthouse_audit` · `list_console_messages` · `open_devtools` · `resolve_devtools_comment` · `reveal_in_devtools` · `screencast_start` · `screencast_stop` · `set_logpoints` · `take_screenshot` · `take_snapshot` |
| `emulation` | 2 | `emulate` · `resize_page` |
| `input` | 9 | `click` · `drag` · `fill` · `fill_form` · `handle_dialog` · `hover` · `press_key` · `type_text` · `upload_file` |
| `memory` | 1 | `take_heapsnapshot` |
| `navigation` | 6 | `close_page` · `list_pages` · `navigate_page` · `new_page` · `select_page` · `wait_for` |
| `network` | 2 | `get_network_request` · `list_network_requests` |
| `performance` | 4 | `performance_analyze_custom_track` · `performance_analyze_insight` · `performance_start_trace` · `performance_stop_trace` |

See the [generated readable inventory](docs/tools.md) and its [machine-readable snapshot](docs/tools.json). A registered tool is not automatically appropriate for every context; see the presets below.
<!-- TOOLS:END -->

With JavaScript evaluation disabled in the strict privacy preset, `evaluate_script` and `set_logpoints` are not registered (38 → 36); `--no-javascript-evaluation` also restricts `data:` and related navigation, so that preset is for tasks that do not need those capabilities. A registered tool is not automatically appropriate for every task; screenshots and traces, for example, can consume substantial context.

## Install and uninstall

**Official one-command entry (requires the `dsh` CLI shipped with DSH):**

```bash
dsh plugin --profile desktop add github:scientificmaniac/dsh-chrome-toolkit
```

Replace `desktop` with your profile (`web`, `headless`, etc.). Restart the host after installing; every session then sees `mcp__chrome-devtools__*`. The first npx run needs network access to fetch the pinned version and launch Chrome. A handshake does not launch the browser; it starts on the first tool call that needs a browser. There is no separate global install of `chrome-devtools-mcp`, but Node.js, npm/npx, a compatible Chrome and DSH itself remain prerequisites.

To uninstall, first remove any user-layer override for this id so no stale reference remains, then run:

```bash
dsh plugin --profile desktop remove dsh-chrome-toolkit
```

### Repository installer (development / local setups)

```bash
git clone https://github.com/scientificmaniac/dsh-chrome-toolkit.git
cd dsh-chrome-toolkit
npm ci
node scripts/install.mjs            # local link install into the web profile; restart after edits
node scripts/install.mjs --check    # read-only environment check
node scripts/install.mjs --uninstall
```

Run `node scripts/install.mjs --help` for `--profile`, `--dsh-home`, `--harness`, `--plugin-spec`, etc. This is a repository convenience script, not a replacement for the official `dsh plugin` path.

## Requirements and compatibility

| Dependency | Actual requirement in this release |
|---|---|
| DeepSeek Harness | Provides the host and `@deepseek-ai/dsh-mcp-client`; must be able to load bundle patches. |
| Node.js / npm | Upstream 1.17.0 declares `engines: ^20.19.0 \|\| ^22.12.0 \|\| >=23`. A working `npx`/npm from Node is required; this plugin declares the same engines range. CI uses Node 22. |
| pnpm | Package manager behind `dsh plugin`; install it as prompted or use `corepack enable` when missing. |
| Browser | Upstream officially supports **Google Chrome and Chrome for Testing only**, requiring the current stable Chrome or newer (with fixes promised for the latest Extended Stable Chrome). Other Chromium builds or Edge may incidentally work but are not guaranteed; do not advertise “Edge supported”. |
| `--channel` | The actual upstream 1.17.0 values are `stable` (default), `beta`, `dev`, `canary`. `msedge` is not an official value. Do not confuse the MCP server's `--channel` with Chrome's own launching flags. |
| Operating systems | Upstream supports Windows, macOS and Linux. This repository's CI runs static checks and the real handshake on Ubuntu and Windows. Real browser behavior depends on the local Chrome version; upgrades require manual cross-platform acceptance. |

## Configuration reference

### Bundle default row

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

`serverName` defines the `mcp__chrome-devtools__*` namespace and must be unique among live MCP clients. `toolCallTimeoutMs` is the per-call timeout; raise it for slow pages or long traces. `failOnStartupError: false` avoids blocking host boot on first failure and lets `dsh-mcp-client` retry with backoff/reconnect. Keep the preset environment unchanged. The MCP client resolves npx cross-platform; on Windows there is no need to manually rewrite `npx` to `.cmd`.

### Upstream launch options (in `config.args`)

| Option | Effect and cautions |
|---|---|
| `chrome-devtools-mcp@<exact-version>` | This repository pins `@1.17.0`; never use a floating tag here. See upgrades below. |
| `--no-usage-statistics` / `--no-performance-crux` | Disable MCP usage telemetry / outgoing CrUX URLs; these are the negated upstream boolean forms. |
| `--redactNetworkHeaders` | Off upstream by default, on in this plugin's presets. Redacts only some sensitive headers. |
| `--no-javascript-evaluation` | Disables evaluation tool entry points and restricts `javascript:`/`data:`/`vbscript:` navigation. Not a JS sandbox. |
| `--no-file-navigations` | Rejects `file:` and relevant `view-source:` navigation for the listed server tools. Not a filesystem sandbox. |
| `--headless` / `--isolated` | No window / fresh temporary data per server process. Both default off upstream; both strict and headless-automation presets enable them. |
| `--workspace=<directory>` | Array/repeatable; only explicitly approved directories. Not present by default. The system temp root is always also present. |
| `--channel <stable\|beta\|dev\|canary>` | Chrome channel, default `stable`; `--executablePath` can select official Chrome/Chrome for Testing executables. |
| `--user-data-dir <directory>` | Override the dedicated debugging data directory. Never point at an active everyday Chrome profile. |
| `--browserUrl <http://...>` and other attach modes | Connect to an existing browser rather than launching via the MCP server; inherits that browser's logged-in state and risks. Not the default. |
| `--idleTimeout <e.g. 30m>` | Upstream 1.17.0's idle reclamation option, disabled by default. Old docs' `--keepAlive` is not present in this version. |

For the full list trust the pinned binary: `npx -y chrome-devtools-mcp@1.17.0 --help`. The official [docs/cli.md](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/cli.md) on the main branch may be ahead of 1.17.0 and is not a substitute for checking the pinned version.

## Pinning, automated checks and explicit upgrade PRs

- `cordis.patch.yml`, every preset and `scripts/lib/upstream.mjs` name only `chrome-devtools-mcp@1.17.0`; the runtime inventory handshake also verifies the server version.
- `npm test`: offline invariants for pins, launch flags, privacy baseline, complete overrides, preset rendering and documentation consistency (see `tests/`).
- `npm run tools:check`: needs an npx cache or network; starts the pinned MCP server for the real handshake and `tools/list`, then compares snapshots and generated docs. It does not start the browser. CI runs `npm test` and `npm run tools:check` on Ubuntu and Windows with Node 22.
- `npm run tools:generate`: after an intentional change, regenerate `docs/tools.json`, `docs/tools.md` and both README blocks and review the diff. Do not hand-edit generated docs.

**Upgrade flow (never auto-merged):**

1. GitHub Actions workflow [`upstream upgrade proposal`](.github/workflows/upstream-upgrade.yml) checks npm `latest` weekly, or accepts an exact version via manual `workflow_dispatch`. Upstream is only a candidate; no floating tag enters the configuration.
2. The workflow confirms the candidate is an exact published version. Only when it differs from the current pin does it run `scripts/upgrade-upstream.mjs <version>` to update the pin, regenerate inventory, and run `npm test` and `npm run tools:check`.
3. If verification passes it pushes `automation/upstream-<version>` and opens or updates a review PR. It never merges into the default branch. A PR created with the default `GITHUB_TOKEN` may not trigger an additional `pull_request` CI run; configure the Actions secret `UPSTREAM_PR_TOKEN` if you want normal PR CI on it. The upgrade workflow itself runs verification first.
4. A reviewer must read upstream release notes/diff, check Node/Chrome compatibility statements, actual CLI flags and new tools/permission changes, inspect generated inventory diffs, and perform real-browser acceptance on target Windows/macOS/Linux (navigation, snapshots, screenshots, upload and workspace gates). A handshake only proves the pinned server starts and documented inventory matches; it is not a full browser regression.
5. After human merge and release, users update the plugin, review their user-layer override and restart. Reproduce an upgrade locally with:
   ```bash
   node scripts/upgrade-upstream.mjs 1.18.0   # example: a reviewed exact version
   npm run tools:generate
   npm test
   npm run tools:check
   ```

## Troubleshooting

| Symptom | Check |
|---|---|
| Slow first start or npx download fails | npm registry access is required. The package is pinned to `1.17.0`; check network/mirror availability for that exact version instead of returning to a floating tag. |
| No browser tools after restart | Check that the plugin is installed in the profile actually launched, the user-layer YAML is a complete entry (not only `args`), and host logs for `mcp-client(chrome-devtools)` startup errors. New rows require restart; repeated failures unregister tools. |
| Chrome missing or too old | Default `stable` needs current stable or newer Google Chrome. Install Chrome/Chrome for Testing within official support and use `--executablePath` if needed. Do not invent `--channel msedge`. |
| Tool timeout | Default per-call timeout is 120 seconds. Raise `toolCallTimeoutMs` for slow networks or long Lighthouse/trace tasks, and check whether Chrome hung or the target blocks automation. |
| Tools/navigation missing under `--no-javascript-evaluation` | Expected: evaluation entry points are unregistered and `javascript:`/`data:`/`vbscript:` navigation is rejected. Do not silently re-enable evaluation in a strict preset to bypass one error; use an appropriate approved preset or change the approach. |
| Local project reads or uploads report a disallowed path | Only system temp is allowed by default. After user approval, use `--workspace=<directory>` to render a complete override and restart. Do not switch to unrestricted filesystem access. |
| `--workspace` still does not permit a write | Check that the target is inside a canonical allowed root. Temp is also allowed, but unrelated project directories are not. Browser downloads or writes by a page are not governed by this option. |
| Windows EPERM switching local link to GitHub source | Run `dsh plugin remove` before `add` so pnpm can replace the old junction. |
| npm scripts report missing `yaml` | Run `npm ci` in the repository root; script dependencies are locked in package.json. |
| `npm run settings` page won't open or reports "请使用终端显示的完整链接" | Open the full link printed in the terminal (including the token after `#`), not just `http://127.0.0.1:<port>/`. The token is valid only for this process; Ctrl+C or 15 idle minutes invalidates it, so copy the new link after restarting. |
| Settings write reports "配置已变化，请重新预览" or "请重新预览并确认覆盖范围" | The patch changed after preview, the preview is older than 2 minutes, the nonce was already used, or replacing an instance was not confirmed. Preview again and tick the confirmation when asked. |
| `doctor` prints "无法唯一核对全部实例" or "进程信息不可用" | This is `unknown`, not an error or a connected signal: confirm the target host is running with this profile's plugin; with multiple hosts add `--host-pid <PID>`; non-Windows has no process checks, use the MCP manager instead. |
| Startup is slow or no browser tools after `--per-session` | Session isolation needs the host Loader and starts one MCP client and Chrome per new Agent, so first start is slower. Confirm the config includes `--isolated` and check host logs for session-client messages. |
| Page state is uncertain after a tool timeout or cancel | Timeout only sends a cancellation signal and cannot guarantee Chrome stopped; check the page and logs before retrying, and make sure nothing was written twice. |

## Repository layout and development

```text
cordis.patch.yml              default bundle row (daily preset + exact pin)
presets/                      complete user overrides: daily / privacy-first / headless-automation / local-project
index.js                      DSH plugin entry: config validation, approval, timeout and session-isolation mounting
client.js                     native settings client (hand-written React factory, no build): three hot-reloadable fields
scripts/lib/upstream.mjs      pinned constant and real stdio MCP handshake client
scripts/lib/presets.mjs       preset rendering and full-override validation (shared by CLI and settings page)
scripts/lib/profile.mjs       profile read/write, backup and concurrent-change protection
scripts/lib/lifecycle.mjs     per-Agent client mounting and timeout cancellation
scripts/lib/diagnostics.mjs   profile config and runtime process inspection
scripts/lib/processes.mjs     Windows process-tree collection and matching
scripts/lib/settings-server.mjs  local settings server (token, preview, write)
scripts/generate-tools.mjs    generates docs/tools.json, docs/tools.md and README blocks (--check compares only)
scripts/preset.mjs            read-only full override renderer; --apply writes; --per-session and other options
scripts/settings.mjs          starts the local settings page
scripts/doctor.mjs            environment, config and process diagnostics
scripts/upgrade-upstream.mjs  explicit candidate-version bump used by humans and the upgrade PR workflow
scripts/install.mjs           local-link install / check / uninstall
scripts/ui/                   settings-page static assets
tests/                        offline invariant and runtime tests; CI and upgrade workflow live in .github/workflows/
docs/                         generated inventory snapshot, readable descriptions, manual integration checklist and Chinese benchmark report
LICENSE                       MIT License (Copyright (c) 2026 YuziSka, Nauchnyy-urod)
```

Development notes: after a local-link install, edits to `cordis.patch.yml` need a host restart; the user-layer override takes precedence over bundle defaults. The exception is `.volatile()` fields saved from native settings, which hot update while the host is alive. The native client depends on `dsh-client-ui-settings` and `dsh-client-ui-plugin-manager`, so the form only appears on DSH 0.4.1+ native settings; older hosts hide it without affecting the rest of the plugin. `npm test` needs no browser; `npm run tools:check` only performs the handshake and does not launch the browser. Real-browser acceptance requires local Chrome; this repository does not misrepresent manual acceptance as full automated coverage.

## License

[MIT](LICENSE) © 2026 YuziSka, Nauchnyy-urod

This plugin originated from [yuzi-ska/DSH-Chrome-devtools](https://github.com/yuzi-ska/DSH-Chrome-devtools) by YuziSka; it has been substantially rewritten and extended by Nauchnyy-urod since v0.2.0.

## References

- [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp): upstream server, README/CLI docs and support statement (the pinned npm package is authoritative for this release).
- [deepseek-ai/deepseek-harness — packages/mcp/mcp-client](https://github.com/deepseek-ai/deepseek-harness/tree/main/packages/mcp/mcp-client): DSH's MCP client bridge.
- [deepseek-ai/deepseek-harness — packages/bundle](https://github.com/deepseek-ai/deepseek-harness/tree/main/packages/bundle) and [plugin CLI](https://github.com/deepseek-ai/deepseek-harness/blob/main/apps/cli/src/plugin.ts): bundle plugins and profile management.
