/**
 * 她的相册：把收到的图存下来，回头还能发出去。
 * 只收图片（按文件头认，不信扩展名），名字只认一层，大小有上限，每次落盘都记一笔。
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_MAX_BYTES = 12 * 1024 * 1024;
const DEFAULT_MAX_FILES = 500;

function cfgOf(raw = {}) {
  return {
    enabled: raw.enabled !== false,
    dir: String(raw.dir || 'data/pics'),
    logFile: String(raw.logFile || 'logs/pics.jsonl'),
    maxBytes: Number(raw.maxBytes) || DEFAULT_MAX_BYTES,
    maxFiles: Number(raw.maxFiles) || DEFAULT_MAX_FILES,
  };
}

function ensureDir(dir) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

function logEvent(c, row) {
  try {
    ensureDir('logs');
    appendFileSync(c.logFile, `${JSON.stringify({ t: new Date().toISOString(), ...row })}\n`);
  } catch {
    // 记不上也不影响存图
  }
}

export function humanBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v}B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)}KB`;
  return `${(v / 1024 / 1024).toFixed(1)}MB`;
}

/** 文件头 → 扩展名。认不出来的再靠 Content-Type 兜一次 */
function sniff(buf) {
  if (!buf || buf.length < 4) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.toString('latin1', 0, 3) === 'GIF') return 'gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  if (buf.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buf.toString('latin1', 8, 12).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return 'heic';
  }
  if ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) || (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)) {
    return 'tiff';
  }
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return 'ico';
  if (buf[0] === 0xff && buf[1] === 0x0a) return 'jxl';
  if (buf.toString('latin1', 0, 4) === '\xff\x0d\x0a\x87') return 'jxl'; // 容器版 JXL
  // SVG 是文本，看开头有没有 <svg
  const head = buf.toString('utf8', 0, Math.min(buf.length, 400)).trim();
  if (/^<svg[\s>]/i.test(head) || (/^<?xml/i.test(head) && /<svg[\s>]/i.test(head))) return 'svg';
  return '';
}

/** Content-Type → 扩展名，给文件头认不出的图片兜底 */
const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heic',
  'image/tiff': 'tiff',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/jxl': 'jxl',
  'image/apng': 'apng',
};

/** 名字只留一层，去掉路径和非法字符 */
function safeName(raw) {
  const s = String(raw || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, 40);
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function countFiles(dir) {
  try {
    return readdirSync(dir).filter((f) => !f.startsWith('.')).length;
  } catch {
    return 0;
  }
}

/** 存一张图：给 url 或 base64，名字不给就按时间起 */
export async function savePicture({ name = '', url = '', base64 = '', path = '' } = {}, rawCfg = {}, meta = {}) {
  const c = cfgOf(rawCfg);
  if (!c.enabled) return { ok: false, reason: '相册没开' };
  ensureDir(c.dir);

  if (countFiles(c.dir) >= c.maxFiles) {
    return { ok: false, reason: `相册满了（${c.maxFiles} 张），先整理一下再存` };
  }

  let buf = null;
  let contentType = '';
  if (base64) {
    buf = Buffer.from(String(base64).replace(/^base64:\/\//, ''), 'base64');
  } else if (path) {
    try {
      buf = readFileSync(String(path));
    } catch (err) {
      return { ok: false, reason: `本地文件读不了：${err.message}` };
    }
  } else if (url) {
    let res;
    try {
      res = await fetch(String(url), {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      return { ok: false, reason: `下载失败：${err.message}` };
    }
    if (!res.ok) return { ok: false, reason: `下载失败：HTTP ${res.status}` };
    contentType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    buf = Buffer.from(await res.arrayBuffer());
  } else {
    return { ok: false, reason: '没给图片地址' };
  }

  if (!buf || !buf.length) return { ok: false, reason: '拿到的是空文件' };
  if (buf.length > c.maxBytes) return { ok: false, reason: `太大了（${humanBytes(buf.length)}），上限 ${humanBytes(c.maxBytes)}` };

  const ext = sniff(buf) || MIME_EXT[contentType] || '';
  if (!ext) return { ok: false, reason: '这不是图片（文件头和类型都对不上）' };

  const base = safeName(name) || `图-${stamp()}`;
  let fileName = `${base}.${ext}`;
  let n = 2;
  while (existsSync(join(c.dir, fileName))) {
    fileName = `${base}-${n}.${ext}`;
    n += 1;
    if (n > 99) return { ok: false, reason: '同名太多了，换个名字' };
  }

  const abs = join(c.dir, fileName);
  writeFileSync(abs, buf);
  logEvent(c, { kind: 'pic-save', file: fileName, bytes: buf.length, ext, by: meta.by || '', scope: meta.scope || '' });
  return { ok: true, name: fileName, bytes: buf.length, ext, path: abs };
}

/** 相册里都有什么，新的排前面 */
export function listPictures(rawCfg = {}, limit = 30) {
  const c = cfgOf(rawCfg);
  ensureDir(c.dir);
  const rows = [];
  for (const f of readdirSync(c.dir)) {
    if (f.startsWith('.')) continue;
    const abs = join(c.dir, f);
    try {
      const st = statSync(abs);
      if (!st.isFile()) continue;
      rows.push({ name: f, size: st.size, at: st.mtime.toISOString() });
    } catch {
      // 读不到就跳
    }
  }
  rows.sort((a, b) => (a.at > b.at ? -1 : 1));
  return rows.slice(0, Math.max(1, Number(limit) || 30));
}

/** 按名字找一张，必须真在相册里 */
export function pathOfPicture(name, rawCfg = {}) {
  const c = cfgOf(rawCfg);
  const clean = safeName(name);
  if (!clean) return '';
  const tryOne = (n) => {
    const abs = join(c.dir, n);
    return existsSync(abs) && statSync(abs).isFile() ? abs : '';
  };
  const direct = tryOne(clean);
  if (direct) return direct;
  // 没写扩展名就猜一遍
  for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'heic', 'tiff', 'svg', 'ico', 'jxl', 'apng']) {
    const hit = tryOne(`${clean}.${ext}`);
    if (hit) return hit;
  }
  // 名字对上一半也行（"心-形象图" 找 "心-形象图-2.png"）
  try {
    const cand = readdirSync(c.dir).filter((f) => f.startsWith(clean));
    if (cand.length === 1) return join(c.dir, cand[0]);
  } catch {
    // 目录读不到就算了
  }
  return '';
}

export function readPicture(name, rawCfg = {}) {
  const abs = pathOfPicture(name, rawCfg);
  if (!abs) return { ok: false, reason: `相册里没有「${name}」` };
  try {
    const buf = readFileSync(abs);
    return { ok: true, name: abs.split(/[\\/]/).pop(), bytes: buf.length, buf, path: abs };
  } catch (err) {
    return { ok: false, reason: `读不出来：${err.message}` };
  }
}

export function pictureBoundary(rawCfg = {}) {
  const c = cfgOf(rawCfg);
  return {
    enabled: c.enabled,
    dir: c.dir,
    maxBytes: c.maxBytes,
    maxFiles: c.maxFiles,
    count: countFiles(c.dir),
    path: join(process.cwd(), c.dir),
  };
}
