/**
 * 她自己的写盘口子：边界全部由 config.json 的 selfmade 段决定。
 * 只能写 data/selfmade/，每次读、写、覆盖、列都记一行日志。
 * 她写的功能里可以 import 这个，但不许直接碰 node:fs。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BOT_ROOT = join(HERE, '..');

const FALLBACK = {
  enabled: true,
  dataDir: 'data/selfmade',
  logFile: 'logs/selfmade.jsonl',
  allowWrite: true,
  allowOverwrite: true,
  allowDelete: false,
  maxFileBytes: 200000,
  maxFiles: 100,
};

let CFG = FALLBACK;
try {
  CFG = { ...FALLBACK, ...(loadConfig().selfmade || {}) };
} catch {
  /* 配置读不出来就用默认值，别把她写崩 */
}

const abs = (p) => (isAbsolute(p) ? p : resolve(BOT_ROOT, p));
export const SELF_DATA_DIR = abs(CFG.dataDir);
const LOG_FILE = abs(CFG.logFile);

function ensureDir(p) {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

/** 审计日志：谁、什么时候、动了什么、为什么被挡 */
export function logEvent(kind, extra = {}) {
  try {
    ensureDir(dirname(LOG_FILE));
    appendFileSync(LOG_FILE, `${JSON.stringify({ t: new Date().toISOString(), kind, ...extra })}\n`, 'utf8');
  } catch {
    /* 日志写不进去也不能把主流程带崩 */
  }
}

function safeName(name) {
  const base = String(name || '').trim().replace(/\\/g, '/').split('/').pop();
  if (!base || base === '.' || base === '..') return '';
  if (base.length > 80) return '';
  return base.replace(/[^\u4e00-\u9fa5A-Za-z0-9._-]/g, '_');
}

function countFiles() {
  try {
    return existsSync(SELF_DATA_DIR) ? readdirSync(SELF_DATA_DIR).length : 0;
  } catch {
    return 0;
  }
}

function guard(name, { writing = false } = {}) {
  if (!CFG.enabled) return '自写功能现在是关着的';
  if (writing && !CFG.allowWrite) return '写这一项在配置里关着（selfmade.allowWrite）';
  const file = safeName(name);
  if (!file) return '名字不合法';
  const full = join(SELF_DATA_DIR, file);
  if (writing && !existsSync(full) && countFiles() >= CFG.maxFiles) {
    return `文件数到顶了（selfmade.maxFiles=${CFG.maxFiles}）`;
  }
  return '';
}

/** 写：追加，只落 data/selfmade，每次留一行 */
export function writeText(name, text) {
  const block = guard(name, { writing: true });
  if (block) {
    logEvent('fs-write-blocked', { file: String(name || ''), reason: block });
    return { ok: false, reason: block };
  }
  const file = safeName(name);
  try {
    ensureDir(SELF_DATA_DIR);
    const body = String(text ?? '');
    const full = join(SELF_DATA_DIR, file);
    const oldSize = existsSync(full) ? statSync(full).size : 0;
    if (oldSize + body.length > CFG.maxFileBytes) {
      const reason = `单个文件写不下了（上限 ${CFG.maxFileBytes} 字节）`;
      logEvent('fs-write-blocked', { file, reason, oldSize, chars: body.length });
      return { ok: false, reason };
    }
    appendFileSync(full, body.endsWith('\n') ? body : `${body}\n`, 'utf8');
    const size = statSync(full).size;
    logEvent('fs-write', { file, chars: body.length, size });
    return { ok: true, file, chars: body.length };
  } catch (err) {
    logEvent('fs-write-fail', { file, error: err.message });
    return { ok: false, reason: err.message };
  }
}

/** 覆盖写：要改文件内容时用 */
export function overwriteText(name, text) {
  const block = guard(name, { writing: true });
  if (block) {
    logEvent('fs-overwrite-blocked', { file: String(name || ''), reason: block });
    return { ok: false, reason: block };
  }
  if (!CFG.allowOverwrite) {
    logEvent('fs-overwrite-blocked', { file: String(name || ''), reason: 'selfmade.allowOverwrite 关着' });
    return { ok: false, reason: '覆盖写在配置里关着（selfmade.allowOverwrite）' };
  }
  const file = safeName(name);
  try {
    ensureDir(SELF_DATA_DIR);
    const full = join(SELF_DATA_DIR, file);
    const body = String(text ?? '');
    if (body.length > CFG.maxFileBytes) {
      const reason = `写不下（上限 ${CFG.maxFileBytes} 字节）`;
      logEvent('fs-overwrite-blocked', { file, reason, chars: body.length });
      return { ok: false, reason };
    }
    const oldSize = existsSync(full) ? statSync(full).size : 0;
    writeFileSync(full, body, 'utf8');
    logEvent('fs-overwrite', { file, oldSize, chars: body.length, size: statSync(full).size });
    return { ok: true, file, chars: body.length };
  } catch (err) {
    logEvent('fs-overwrite-fail', { file, error: err.message });
    return { ok: false, reason: err.message };
  }
}

/** 读：返回文本本身（没有就是空串），这样她写 const raw = readText('x') 就能直接用 */
export function readText(name, maxChars = 3000) {
  if (!CFG.enabled) return '';
  const file = safeName(name);
  if (!file) return '';
  try {
    const full = join(SELF_DATA_DIR, file);
    if (!existsSync(full)) return '';
    const text = readFileSync(full, 'utf8').slice(0, maxChars);
    logEvent('fs-read', { file, chars: text.length });
    return text;
  } catch {
    return '';
  }
}

/** 列：看自己存了些什么 */
export function listFiles() {
  if (!CFG.enabled) return [];
  try {
    ensureDir(SELF_DATA_DIR);
    const out = readdirSync(SELF_DATA_DIR).map((n) => {
      const st = statSync(join(SELF_DATA_DIR, n));
      return { name: n, size: st.size, at: st.mtime.toISOString() };
    });
    logEvent('fs-list', { count: out.length });
    return out;
  } catch {
    return [];
  }
}

/** 删除：配置里默认关，这是故意的 */
export function removeFile(name) {
  const file = safeName(name);
  if (!CFG.allowDelete) {
    logEvent('fs-delete-blocked', { file, reason: 'selfmade.allowDelete 关着' });
    return { ok: false, reason: '删东西这一项在配置里是关着的（selfmade.allowDelete）' };
  }
  return { ok: false, reason: '还没实现，先别删' };
}

export function pathOf(name) {
  const file = safeName(name);
  return file ? normalize(join(SELF_DATA_DIR, file)).split(sep).join('/') : '';
}

/** 当前生效的边界（给启动日志和审计用） */
export function boundary() {
  return {
    enabled: CFG.enabled,
    dataDir: SELF_DATA_DIR,
    logFile: LOG_FILE,
    allowWrite: CFG.allowWrite,
    allowOverwrite: CFG.allowOverwrite,
    allowDelete: CFG.allowDelete,
    maxFileBytes: CFG.maxFileBytes,
    maxFiles: CFG.maxFiles,
    usedFiles: countFiles(),
  };
}
