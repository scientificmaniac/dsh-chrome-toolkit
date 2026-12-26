# chrome-devtools-mcp@1.17.0 工具清单（自动生成）

> 由 `scripts/generate-tools.mjs` 在默认隐私参数下调用真实 `initialize` + `tools/list` 生成；共 **38** 个。DSH 注册后的实际名称为 `mcp__chrome-devtools__<name>`。

<!-- 完整描述来自 tools/list；机器可读快照见 tools.json。 -->

## 调试与检查 · `debugging`（14）

### `evaluate_script`

`readOnlyHint: false · conditions: javascriptEvaluation`

Evaluate JavaScript inside the target page. The source can be provided inline or loaded from a local file. Returns the response as JSON, so returned values have to be JSON-serializable.

### `get_console_message`

`readOnlyHint: true`

Gets a console message by its ID. You can get all messages by calling list_console_messages.

### `get_css_styles`

`readOnlyHint: true`

Retrieve computed styles, matched CSS rules, inline styles (element.style), inherited styles, custom properties, and cascade wrappers (@layer, @media, @container, @scope) for an element identified by its UID.
Computed styles for the target element itself (not its pseudo-elements) appears as the first entry, showing display, width, height, and properties from matched or inherited rules; pass computedProperties to include additional CSS properties in Computed styles.
Matched CSS rules follow from highest to lowest cascade precedence and include source line numbers (e.g. index:196). Active (winning) declarations have no prefix tag, while (losing) overridden declarations are prefixed with [overloaded]. Declarations referencing custom properties via var() include their resolved token values as inline comments (e.g. color: var(--brand); /* #ff0000 */). Computed styles shows final browser-computed longhand values.
Treat the matched cascade and computed values as authoritative.
Results are paginated (10 entries per page by default); use pageIdx to page through the remaining rules. Requires a UID from take_snapshot.

### `get_devtools_comments`

`readOnlyHint: true · conditions: devtoolsComments`

Retrieve user comments from the DevTools window for the page. If no comment is pending, waits up to `timeout` ms for the user to send one, then returns. Call it again to keep waiting.

### `lighthouse_audit`

`readOnlyHint: false`

Get Lighthouse scores, failing audits, and the DOM nodes they flag for accessibility, SEO, best practices, and agentic browsing. Full reports are saved to disk. This excludes performance. For performance audits, run performance_start_trace

### `list_console_messages`

`readOnlyHint: true`

List all console messages for the target page since the last navigation.

### `open_devtools`

`readOnlyHint: true · conditions: devtoolsComments`

Open a DevTools window for the selected page.

### `resolve_devtools_comment`

`readOnlyHint: false · conditions: devtoolsComments`

Append an agent reply to a DevTools comment thread and mark it as resolved.

### `reveal_in_devtools`

`readOnlyHint: true · conditions: devtoolsComments`

Navigate DevTools to a specified panel and highlight a target DOM node or network request. The parameters uid and reqid are mutually exclusive.

### `screencast_start`

`readOnlyHint: false`

Starts recording a screencast (video) of the target page, or of its browser window when browserWindow is true.

### `screencast_stop`

`readOnlyHint: false`

Stops the active screencast recording on the target page.

### `set_logpoints`

`readOnlyHint: false · conditions: javascriptEvaluation`

Set the complete set of logpoints of the selected page: logpoints not in the list are removed, new ones are added, and an empty list removes all. A logpoint logs expressions to the console every time a line executes, without pausing or changing the source, like logpoints in the DevTools Sources panel. Locations are script URLs or original source files resolved through source maps (not available with --no-source-maps; scripts in workers and out-of-process iframes are not supported). A location in a generated script moves to its original source line when a source map covers it, and locations on the same line become one logpoint with the last expression. Output appears in list_console_messages; an expression that throws produces an error message without text. Logpoints survive reloads and navigations until removed or the page is closed. The response lists the resulting logpoints and where they are bound.

### `take_screenshot`

`readOnlyHint: false`

Take a screenshot of the page or element.

### `take_snapshot`

`readOnlyHint: false`

Take a text snapshot of the target page based on the a11y tree. The snapshot lists page elements along with a unique
identifier (uid). Always use the latest snapshot. Prefer taking a snapshot over taking a screenshot. The snapshot indicates the element selected
in the DevTools Elements panel (if any).

## 模拟 · `emulation`（2）

### `emulate`

`readOnlyHint: false`

Emulates various features on the target page. Each call replaces all emulation settings (except extraHttpHeaders), so pass all desired settings in a single call.

### `resize_page`

`readOnlyHint: false`

Requests the specified page dimensions. Chrome may enforce a minimum window size, so the resulting page dimensions can differ from the requested values.

## 输入交互 · `input`（9）

### `click`

`readOnlyHint: false`

Clicks on the provided element

### `drag`

`readOnlyHint: false`

Drag an element onto another element

### `fill`

`readOnlyHint: false`

Type text into an input, text area or select an option from a <select> element.

### `fill_form`

`readOnlyHint: false`

Fill out multiple form elements (inputs, selects, checkboxes, radios) at once. ALWAYS prefer this tool over multiple individual 'fill' or 'click' calls when interacting with forms. It is significantly faster, more reliable, and reduces turn count. Example: Fill username, password, and check "Remember Me" in one call.

### `handle_dialog`

`readOnlyHint: false`

If a browser dialog was opened, use this command to handle it

### `hover`

`readOnlyHint: false`

Hover over the provided element

### `press_key`

`readOnlyHint: false`

Press a key or key combination. Use this when other input methods like fill() cannot be used (e.g., keyboard shortcuts, navigation keys, or special key combinations). Note: On macOS, native <select> elements cannot be operated with ArrowDown/Enter via press_key; use fill() on the combobox or click() on the option instead.

### `type_text`

`readOnlyHint: false`

Type text using keyboard into a previously focused input

### `upload_file`

`readOnlyHint: false`

Upload a file through a provided element.

## 内存 · `memory`（1）

### `take_heapsnapshot`

`readOnlyHint: false`

Capture a heap snapshot of the target page. Use to analyze the memory distribution of JavaScript objects and debug memory leaks.

## 页面与导航 · `navigation`（6）

### `close_page`

`readOnlyHint: false`

Closes the page by its index. The last open page cannot be closed.

### `list_pages`

`readOnlyHint: true`

Get a list of pages open in the browser.

### `navigate_page`

`readOnlyHint: false`

Go to a URL, or back, forward, or reload. Use project URL if not specified otherwise.

### `new_page`

`readOnlyHint: false`

Open a new tab and load a URL. Use project URL if not specified otherwise.

### `select_page`

`readOnlyHint: true`

Select a page as a context for future tool calls.

### `wait_for`

`readOnlyHint: true`

Wait for the specified text to appear on the selected page. By default, hidden text is also matched. Set visible to true to wait until the matched text is visible.

## 网络 · `network`（2）

### `get_network_request`

`readOnlyHint: false`

Gets a network request by an optional reqid, if omitted returns the currently selected request in the DevTools Network panel. Useful for inspecting request headers (including 'Cookie') and response headers (including 'Set-Cookie' and directives).

### `list_network_requests`

`readOnlyHint: true`

Lists the most recent requests for the target page since the last navigation.

## 性能 · `performance`（4）

### `performance_analyze_custom_track`

`readOnlyHint: true`

Analyzes a custom extensibility track (from console.timeStamp or performance.measure) in the most recently recorded performance trace, returning top entry inclusive durations and paginated individual entries. Applies only to custom tracks listed under "# Custom tracks" in the trace summary, not built-in tracks such as Main, Network, or Frames.

### `performance_analyze_insight`

`readOnlyHint: true`

Provides more detailed information on a specific Performance Insight of an insight set that was highlighted in the results of a trace recording.

### `performance_start_trace`

`readOnlyHint: false`

Start a performance trace on the target webpage. Use to find frontend performance issues, Core Web Vitals (LCP, INP, CLS), and improve page load speed.

### `performance_stop_trace`

`readOnlyHint: false`

Stop the active performance trace recording on the target webpage.
