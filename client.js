// DSH 原生客户端半侧：把 Chrome Toolkit 的可热更新配置挂到「插件 → dsh-chrome-toolkit」页面。
// 手工打包为 __ModuleLoader__ 工厂，只复用宿主提供的 react 与原生设置表单句柄。
window.__ModuleLoader__.load({
  id: 'dsh-chrome-toolkit',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var BUNDLE_ID = 'dsh-chrome-toolkit';
    var ENTRY_ID = 'mcp-chrome-devtools';
    var MAX_TIMEOUT = 2147483647;
    var muted = { color: 'var(--dsw-alias-label-secondary, #6b7280)', fontSize: '12px', lineHeight: '18px', margin: '4px 0 0' };
    var errorText = { color: 'var(--dsw-alias-state-error-primary, #d94848)', fontSize: '12px', lineHeight: '18px', margin: '4px 0 0' };
    var primary = { color: 'var(--dsw-alias-label-primary, #111827)', fontSize: '14px', lineHeight: '20px', fontWeight: 600, display: 'block' };
    var row = { padding: '14px 0', borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.18))' };
    var control = { minWidth: '220px', maxWidth: '100%', fontSize: '13px', padding: '6px 8px', boxSizing: 'border-box' };

    function SaveError(props) {
      return props.failed ? h('p', { role: 'alert', style: errorText }, '宿主未接受这次修改，已保留原配置。请确认当前 profile 可写后重试。') : null;
    }

    function PolicyField(props) {
      var pendingState = useState(false);
      var pending = pendingState[0], setPending = pendingState[1];
      var failedState = useState(false);
      var failed = failedState[0], setFailed = failedState[1];
      function change(event) {
        var next = event.target.value;
        if (next === props.value || pending) return;
        setPending(true); setFailed(false);
        Promise.resolve(props.save('policy', next)).then(function (ok) {
          setPending(false); setFailed(!ok);
        }, function () { setPending(false); setFailed(true); });
      }
      return h('div', { style: row, 'data-field': 'policy' },
        h('label', { style: primary, htmlFor: 'dsh-chrome-policy' }, 'Chrome 工具审批策略'),
        h('p', { style: muted }, 'ask：需要审批的调用交给 DSH 宿主审批通道逐次确认；deny：直接拒绝这些调用，不进入浏览器。免审批的只读检查不受影响。此设置不改变宿主自身的审批配置。'),
        h('select', { id: 'dsh-chrome-policy', style: Object.assign({}, control, { marginTop: '8px' }), value: props.value, disabled: !props.writable || pending, onChange: change, 'aria-label': 'Chrome 工具审批策略' },
          h('option', { value: 'ask' }, 'ask · 逐次审批'),
          h('option', { value: 'deny' }, 'deny · 敏感操作直接拒绝')),
        pending ? h('p', { style: muted, role: 'status' }, '保存中…') : null,
        h(SaveError, { failed: failed }));
    }

    function TimeoutField(props) {
      var draftState = useState(String(props.value));
      var draft = draftState[0], setDraft = draftState[1];
      var pendingState = useState(false);
      var pending = pendingState[0], setPending = pendingState[1];
      var failedState = useState('');
      var failed = failedState[0], setFailed = failedState[1];
      useEffect(function () { setDraft(String(props.value)); }, [props.value]);
      function commit(event) {
        event.preventDefault();
        if (pending || !props.writable) return;
        var text = String(draft).trim();
        var next = Number(text);
        if (!/^\d+$/.test(text) || !Number.isSafeInteger(next) || next < 1 || next > MAX_TIMEOUT) {
          setFailed('请输入 1–2147483647 之间的整数毫秒数。');
          return;
        }
        if (next === props.value) { setFailed(''); return; }
        setPending(true); setFailed('');
        Promise.resolve(props.save('toolCallTimeoutMs', next)).then(function (ok) {
          setPending(false); setFailed(ok ? '' : '宿主未接受这次修改，预算保持原值。');
        }, function () { setPending(false); setFailed('保存请求失败，预算保持原值。'); });
      }
      return h('form', { style: row, 'data-field': 'toolCallTimeoutMs', onSubmit: commit },
        h('label', { style: primary, htmlFor: 'dsh-chrome-timeout' }, '单次 Chrome 工具调用预算（毫秒）'),
        h('p', { style: muted }, '从调用进入派发阶段开始计时；超时后向 MCP 发出取消，浏览器后台任务可能仍在运行。只影响之后开始的调用，正在执行的调用保留原定时器。默认 120000。'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginTop: '8px' } },
          h('input', { id: 'dsh-chrome-timeout', type: 'number', inputMode: 'numeric', min: 1, max: MAX_TIMEOUT, step: 1, style: control, value: draft, disabled: !props.writable || pending, onChange: function (event) { setDraft(event.target.value); setFailed(''); }, 'aria-label': '单次 Chrome 工具调用预算（毫秒）' }),
          h('button', { type: 'submit', disabled: !props.writable || pending || draft === String(props.value), style: { fontSize: '13px', padding: '6px 12px', cursor: 'pointer' } }, pending ? '保存中…' : '保存预算')),
        failed ? h('p', { role: 'alert', style: errorText }, failed) : null);
    }

    function parseDenyTools(text) {
      var seen = Object.create(null);
      var list = [];
      String(text).split(/[\s,，、;；]+/).forEach(function (part) {
        var name = part.trim();
        if (!name || seen[name]) return;
        seen[name] = true; list.push(name);
      });
      return list;
    }

    function sameList(left, right) {
      return left.length === right.length && left.every(function (item, index) { return item === right[index]; });
    }

    function DenyToolsField(props) {
      var current = Array.isArray(props.value) ? props.value : [];
      var draftState = useState(current.join(', '));
      var draft = draftState[0], setDraft = draftState[1];
      var pendingState = useState(false);
      var pending = pendingState[0], setPending = pendingState[1];
      var failedState = useState('');
      var failed = failedState[0], setFailed = failedState[1];
      useEffect(function () { setDraft((Array.isArray(props.value) ? props.value : []).join(', ')); }, [JSON.stringify(props.value)]);
      function commit(event) {
        event.preventDefault();
        if (pending || !props.writable) return;
        var base = Array.isArray(props.value) ? props.value : [];
        var next = parseDenyTools(draft);
        if (sameList(base, next)) { setFailed(''); setDraft(base.join(', ')); return; }
        setPending(true); setFailed('');
        Promise.resolve(props.save('denyTools', next)).then(function (ok) {
          setPending(false); setFailed(ok ? '' : '宿主未接受这次修改，禁止列表保持原值。');
        }, function () { setPending(false); setFailed('保存请求失败，禁止列表保持原值。'); });
      }
      return h('form', { style: row, 'data-field': 'denyTools', onSubmit: commit },
        h('label', { style: primary, htmlFor: 'dsh-chrome-deny-tools' }, '始终禁止的 Chrome 工具'),
        h('p', { style: muted }, '填写 MCP 工具名（不含 mcp__chrome-devtools__ 前缀），用逗号或空格分隔，例如 upload_file, evaluate_script。无论审批策略是 ask 还是 deny，命中的工具都会被直接拒绝；修改立即约束后续和尚未进入浏览器的调用。留空表示不按名称禁止。'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginTop: '8px' } },
          h('input', { id: 'dsh-chrome-deny-tools', type: 'text', autoComplete: 'off', spellCheck: false, style: Object.assign({}, control, { flex: '1 1 260px' }), value: draft, disabled: !props.writable || pending, placeholder: '例如 upload_file, evaluate_script', onChange: function (event) { setDraft(event.target.value); setFailed(''); }, 'aria-label': '始终禁止的 Chrome 工具名' }),
          h('button', { type: 'submit', disabled: !props.writable || pending || sameList(current, parseDenyTools(draft)), style: { fontSize: '13px', padding: '6px 12px', cursor: 'pointer' } }, pending ? '保存中…' : '保存禁止列表')),
        failed ? h('p', { role: 'alert', style: errorText }, failed) : null);
    }

    function ChromeToolkitSettings(props) {
      var snapshot = props.useSettings(function (current) { return current; });
      if (snapshot.status === 'unavailable') {
        return h('p', { style: muted, 'data-dsh-chrome-toolkit-settings': 'unavailable' }, '当前 profile 未暴露 mcp-chrome-devtools 的原生配置表单。请确认 dsh-chrome-toolkit 已启用，或直接编辑 profile 补丁。');
      }
      if (snapshot.status !== 'ready' || !snapshot.value) return null;
      var value = snapshot.value;
      var writable = !!snapshot.writable;
      return h('section', { 'aria-label': 'Chrome Toolkit 原生设置', 'data-dsh-chrome-toolkit-settings': 'ready', style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
        h('p', { style: { color: 'var(--dsw-alias-label-secondary, #6b7280)', fontSize: '13px', lineHeight: '20px', margin: '0 0 4px' } }, '这里只编辑 DSH 原生设置服务暴露的可热更新字段。启动参数、实例名、会话隔离、隐私预设与诊断路径仍需通过 profile 补丁或 scripts/preset.mjs 配置；本页不替代独立设置服务的预览、确认与备份流程。'),
        !writable ? h('p', { role: 'status', style: muted }, '当前配置只读（例如被更高优先级覆盖或命令行指定），仅展示生效值。') : null,
        h(PolicyField, { value: value.policy, writable: writable, save: props.save }),
        h(TimeoutField, { value: value.toolCallTimeoutMs, writable: writable, save: props.save }),
        h(DenyToolsField, { value: value.denyTools, writable: writable, save: props.save }));
    }

    exports.inject = ['slots', 'configForms'];
    exports.apply = function apply(ctx) {
      var form = ctx.configForms.get(ENTRY_ID);
      var injected = {
        hooks: { settings: form },
        save: function (field, value) {
          try { return Promise.resolve(form.set(field, value)).catch(function () { return false; }); }
          catch (_error) { return Promise.resolve(false); }
        },
      };
      ctx.effect(function () {
        return ctx.configForms.whileServed([ENTRY_ID], function () {
          return ctx.slots.inject('plugins.bundle.config', function () {
            return ctx.slots.register({
              name: 'plugins.bundle.config',
              key: BUNDLE_ID,
              inject: function () { return injected; },
            }, ChromeToolkitSettings);
          });
        });
      }, 'chrome-toolkit: native settings section');
    };
    return module.exports;
  },
  meta: function () { return { stylesheets: {} }; },
});
