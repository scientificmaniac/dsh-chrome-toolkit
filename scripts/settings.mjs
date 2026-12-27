#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { startSettings } from './lib/settings-server.mjs';

const { values } = parseArgs({ options: { profile: { type: 'string', default: 'desktop' } } });
const { url } = await startSettings(values.profile);
console.log('请在本机打开以下临时链接，勿转发。按 Ctrl+C 关闭，空闲 15 分钟自动退出。\n' + url);
