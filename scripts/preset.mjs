#!/usr/bin/env node
// 默认只预览，显式 --apply 才写入目标 profile。
import yaml from 'yaml';
import { PRESETS, buildPreset } from './lib/presets.mjs';
import { updateProfile } from './lib/profile.mjs';

const USAGE = `用法：
  node scripts/preset.mjs --list
  node scripts/preset.mjs <preset> [--workspace <已确认存在的目录>]...

预设：
  daily-debug          日常可信调试（bundle 默认）：有头、专用持久 profile、JS 求值可用、file: 导航禁用
  privacy-first        严格隐私：无头、隔离、禁 JS 求值入口、禁 file: 导航，仅临时目录
  headless-automation  无头自动化：无头、隔离、保留 JS 求值、禁 file: 导航，仅临时目录
  local-project        本地项目调试：有头、JS/本地文件导航可用；必须至少给一个 --workspace

--workspace 可给任意预设追加允许根；只接受已存在目录，拒绝盘符/文件系统根。
--instance <小写字母数字短横线，最多16字符>  新建独立命名空间并强制隔离
--timeout-ms <毫秒>    单次调用超时；--startup-ms <毫秒> 单次启动预算
--idle <30m|90s|2h>   浏览器空闲回收（会关闭已启动的页面）
--mode <slim|light|memory|mock>  精简、裁剪类别、内存分析、网络模拟
--per-session          每个新 Agent 单独创建和回收隔离的 Chrome MCP
--on-demand            只预注册加载器；已加载工具逐次审批
--policy <ask|deny>    风险操作请求一次审批或直接拒绝
--deny <工具原名>      始终拒绝，可重复
--apply <profile>      写入指定已启用插件的 profile，自动备份；同 id 需加 --replace
默认仅打印 YAML，重启宿主后在 MCP 管理器检查实例。
`;

function fail(message) {
  console.error(`错误：${message}\n\n${USAGE}`);
  process.exit(1);
}

function parseArgs(argv) {
  let preset;
  const workspaces = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      process.exit(0);
    }
    if (arg === '--list') {
      console.log(PRESETS.join('\n'));
      process.exit(0);
    }
    if (['--replace', '--on-demand', '--per-session'].includes(arg)) {
      options[arg.slice(2)] = true;
    } else if (['--apply', '--timeout-ms', '--startup-ms', '--instance', '--idle', '--mode', '--policy', '--deny'].includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) fail(arg + ' 后缺少值');
      if (arg === '--deny') (options.deny ??= []).push(value);
      else options[arg.slice(2)] = value;
    } else if (arg === '--workspace') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) fail('--workspace 后缺少目录');
      workspaces.push(argv[++i]);
    } else if (arg.startsWith('--workspace=')) {
      const value = arg.slice('--workspace='.length);
      if (!value) fail('--workspace= 后缺少目录');
      workspaces.push(value);
    } else if (arg.startsWith('-')) {
      fail(`未知选项 ${arg}`);
    } else if (preset === undefined) {
      preset = arg;
    } else {
      fail(`多余参数 ${arg}`);
    }
  }
  if (!preset) fail('未指定预设');
  if (!PRESETS.includes(preset)) fail(`未知预设 ${preset}`);
  return { preset, workspaces, options };
}

const { preset, workspaces, options } = parseArgs(process.argv.slice(2));
let entries, roots;
if (options.replace && !options.apply) fail('--replace 需要 --apply');
try {
  ({ entries, roots } = buildPreset(preset, workspaces, options));
  if (options.apply) {
    const { file, backup } = updateProfile(options.apply, entries[0], options.replace);
    console.log('已更新 ' + file + (backup ? '\n备份 ' + backup : '') + '\n重启宿主后检查 MCP 状态。');
    process.exit(0);
  }
} catch (error) { fail(error.message); }

const header = [
  `# 由 scripts/preset.mjs 生成：预设 ${preset}`,
  '# 请把下面整个条目追加到用户 profile 的 cordis.patch.yml；同 id 的 config 为整块替换，勿删字段。',
  `# 生效的 --workspace（经命令行显式确认的目录）：${roots.length ? roots.join('；') : '无，仅上游始终允许的系统临时目录'}`,
  '# 这些参数不是网络隔离、浏览器沙箱或完整防数据外泄方案；重启宿主后复查实际启动参数。',
  '',
].join('\n');
process.stdout.write(header + yaml.stringify(entries, { lineWidth: 0 }));
