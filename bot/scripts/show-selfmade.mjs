/**
 * 看她自己写了什么、动了什么。
 *   node scripts\show-selfmade.mjs        → 最近 20 条
 *   node scripts\show-selfmade.mjs 50     → 最近 50 条
 *   node scripts\show-selfmade.mjs 50 fs-write  → 只看写盘
 */

import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG = join(HERE, '..', 'logs', 'selfmade.jsonl');

const args = process.argv.slice(2);
const limit = Number(args[0]) > 0 ? Number(args[0]) : 20;
const only = args[1] || '';

if (!existsSync(LOG)) {
  console.log('还没有 selfmade 日志。她还没写过东西，或还没人核过。');
  process.exit(0);
}

const lines = readFileSync(LOG, 'utf8').split('\n').filter((l) => l.trim());
let picked = lines.map((l) => {
  try {
    return JSON.parse(l);
  } catch {
    return null;
  }
}).filter(Boolean);
if (only) picked = picked.filter((x) => x.kind === only);
picked = picked.slice(-limit);

const LABEL = {
  'code-dropped': '她交上来',
  'code-rejected': '被安检挡',
  enabled: '核过挂上',
  run: '被调用',
  'run-blocked': '没核就调',
  'run-fail': '跑出错',
  'run-load-fail': '加载失败',
  'fs-write': '写了文件',
  'fs-overwrite': '覆盖写',
  'fs-read': '读了文件',
  'fs-list': '列文件',
};

for (const e of picked) {
  const t = new Date(e.t);
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
  const label = LABEL[e.kind] || e.kind;
  let detail = '';
  if (e.kind === 'run') detail = `${e.name} → ${e.outChars} 字 / ${e.ms}ms`;
  else if (e.kind === 'code-dropped') detail = `${e.name}（${e.chars} 字，来自 ${e.who || '?'}）`;
  else if (e.kind === 'code-rejected') detail = `${e.name}：${e.reason}`;
  else if (e.kind === 'enabled') detail = `${e.name}（${e.by}）`;
  else if (e.kind.startsWith('fs-')) detail = `${e.file || ''}${e.chars ? ` ${e.chars} 字` : ''}`;
  else detail = e.name || e.reason || '';
  console.log(`${hhmm}  ${label.padEnd(5)}  ${detail}`);
}

console.log(`\n共 ${lines.length} 条记录，本次显示 ${picked.length} 条。日志：logs\\selfmade.jsonl`);
