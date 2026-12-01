/**
 * 她自己的文档区：能新建、能追加、能覆盖（覆盖前把旧版留一份），只落 data/docs/。
 * 边界全部由 config.json 的 herdocs 段决定；每次写、改、读、列都记一行 logs/docs.jsonl。
 * 删不了——这一项在配置里默认是关的。
 */

import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { readDocument } from './docs.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BOT_ROOT = join(HERE, '..');

const FALLBACK = {
  enabled: true,
  dir: 'data/docs',
  logFile: 'logs/docs.jsonl',
  allowWrite: true,
  allowOverwrite: true,
  allowDelete: false,
  maxFileBytes: 500000,
  maxFiles: 200,
  formats: ['md', 'txt', 'csv', 'json', 'docx'],
  keepHistory: true,
};

let CFG = FALLBACK;
try {
  CFG = { ...FALLBACK, ...(loadConfig().herdocs || {}) };
} catch {
  /* 配置读不出来就用默认值，别把她写崩 */
}

const abs = (p) => (isAbsolute(p) ? p : resolve(BOT_ROOT, p));
export const DOC_DIR = abs(CFG.dir);
const HISTORY_DIR = join(DOC_DIR, '_history');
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

/** 文件名只认一层：去掉任何路径，剩下的中文/字母/数字/点横线下划线保留 */
function safeName(name) {
  const base = String(name || '')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .pop();
  if (!base || base === '.' || base === '..') return '';
  if (base.length > 80) return '';
  return base.replace(/[^\u4e00-\u9fa5A-Za-z0-9._-]/g, '_');
}

function countFiles() {
  try {
    if (!existsSync(DOC_DIR)) return 0;
    return readdirSync(DOC_DIR).filter((n) => n !== '_history').length;
  } catch {
    return 0;
  }
}

function extOf(name) {
  return extname(String(name || '')).replace('.', '').toLowerCase();
}

/* ---------------- docx：最小的那个包，够 Word 打开就行 ---------------- */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function dosStamp(now = new Date()) {
  const t = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const d = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;
  return { t, d };
}

/** 手写 zip（全 store，不压缩）：Word 认这个结构 */
function zipStore(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const { t, d } = dosStamp();
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // 文件名按 UTF-8
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(t, 10);
    local.writeUInt16LE(d, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(t, 12);
    cd.writeUInt16LE(d, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += 30 + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

const xmlEscape = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

/** 一行一段，空行就是空段；# 开头那行当标题（稍大稍粗） */
export function buildDocx(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const paras = lines
    .map((line) => {
      const isTitle = /^#{1,3}\s+/.test(line);
      const body = isTitle ? line.replace(/^#{1,3}\s+/, '') : line;
      const size = isTitle ? 32 : 24; // 半磅：16pt / 12pt
      const bold = isTitle ? '<w:b/>' : '';
      return `<w:p><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="宋体" w:hAnsi="Times New Roman"/>${bold}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xmlEscape(body)}</w:t></w:r></w:p>`;
    })
    .join('');
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zipStore([
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: '_rels/.rels', data: RELS },
    { name: 'word/document.xml', data: doc },
  ]);
}

/* ------------------------------- 对外 ------------------------------- */

function guard(name) {
  if (!CFG.enabled) return '文档区现在是关着的（herdocs.enabled）';
  if (!CFG.allowWrite) return '写文档这一项在配置里关着（herdocs.allowWrite）';
  const file = safeName(name);
  if (!file) return '名字不合法（只能一层，不许带路径）';
  const ext = extOf(file);
  if (!ext) return '得带扩展名：md / txt / csv / json / docx';
  if (!CFG.formats.includes(ext)) return `这种格式我不写：.${ext}（能写 ${CFG.formats.join(' / ')}）`;
  return '';
}

/**
 * 写一份文档。
 * mode: overwrite（默认，覆盖旧内容，旧版留到 _history）/ append（追加）
 * 返回 { ok, name, path, bytes, chars, mode, backedUp }
 */
export function writeDoc({ name, content, mode = 'overwrite', format = '' } = {}) {
  let file = safeName(name);
  if (file && !extOf(file) && format) file = `${file}.${String(format).replace(/^\./, '').toLowerCase()}`;
  const block = guard(file);
  if (block) {
    logEvent('doc-blocked', { file: String(name || ''), reason: block, mode });
    return { ok: false, reason: block };
  }
  if (mode === 'overwrite' && !CFG.allowOverwrite) {
    logEvent('doc-blocked', { file, reason: 'herdocs.allowOverwrite 关着', mode });
    return { ok: false, reason: '覆盖写在配置里关着（herdocs.allowOverwrite）' };
  }

  const full = join(DOC_DIR, file);
  const exists = existsSync(full);
  if (!exists && countFiles() >= CFG.maxFiles) {
    const reason = `文档数到顶了（herdocs.maxFiles=${CFG.maxFiles}）`;
    logEvent('doc-blocked', { file, reason, mode });
    return { ok: false, reason };
  }

  const ext = extOf(file);
  const body = String(content ?? '');
  let bytes;
  if (ext === 'docx') {
    bytes = buildDocx(body);
  } else {
    const text = mode === 'append' && exists ? readFileSync(full, 'utf8') + body : body;
    bytes = Buffer.from(text, 'utf8');
  }
  if (bytes.length > CFG.maxFileBytes) {
    const reason = `写不下（上限 ${CFG.maxFileBytes} 字节，这份 ${bytes.length}）`;
    logEvent('doc-blocked', { file, reason, mode, bytes: bytes.length });
    return { ok: false, reason };
  }

  let backedUp = '';
  try {
    ensureDir(DOC_DIR);
    // 覆盖前留旧版：真改坏了还能翻回来
    if (exists && CFG.keepHistory) {
      ensureDir(HISTORY_DIR);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const base = basename(file, `.${ext}`);
      backedUp = `${base}.${stamp}.${ext}`;
      copyFileSync(full, join(HISTORY_DIR, backedUp));
    }
    writeFileSync(full, bytes);
    const result = {
      ok: true,
      name: file,
      path: normalize(full).split(sep).join('/'),
      bytes: bytes.length,
      chars: ext === 'docx' ? body.length : bytes.toString('utf8').length,
      mode: exists ? mode : 'create',
      backedUp,
    };
    logEvent(mode === 'append' && exists ? 'doc-append' : exists ? 'doc-overwrite' : 'doc-create', {
      file,
      bytes: result.bytes,
      chars: result.chars,
      backedUp: backedUp || undefined,
    });
    return result;
  } catch (err) {
    logEvent('doc-write-fail', { file, error: err.message, mode });
    return { ok: false, reason: err.message };
  }
}

/** 读回来看看：文本类直接给字，docx 用那套解包的 */
export function readDoc(name, maxChars = 3000) {
  const file = safeName(name);
  if (!file) return { ok: false, reason: '名字不合法' };
  const full = join(DOC_DIR, file);
  if (!existsSync(full)) {
    logEvent('doc-read-miss', { file });
    return { ok: false, reason: '我这儿没有这份' };
  }
  try {
    const ext = extOf(file);
    let text = '';
    if (ext === 'docx') {
      text = readDocument(readFileSync(full), file).text || '';
    } else {
      text = readFileSync(full, 'utf8');
    }
    logEvent('doc-read', { file, chars: text.length });
    return { ok: true, name: file, text: text.slice(0, maxChars), chars: text.length };
  } catch (err) {
    logEvent('doc-read-fail', { file, error: err.message });
    return { ok: false, reason: err.message };
  }
}

/** 列：我这儿都存了些什么 */
export function listDocs() {
  if (!CFG.enabled) return [];
  try {
    ensureDir(DOC_DIR);
    const out = readdirSync(DOC_DIR)
      .filter((n) => n !== '_history')
      .map((n) => {
        const st = statSync(join(DOC_DIR, n));
        return { name: n, size: st.size, at: st.mtime.toISOString() };
      })
      .sort((a, b) => (a.at < b.at ? 1 : -1));
    logEvent('doc-list', { count: out.length });
    return out;
  } catch {
    return [];
  }
}

export function pathOf(name) {
  const file = safeName(name);
  return file ? normalize(join(DOC_DIR, file)).split(sep).join('/') : '';
}

/** 删：配置里默认关着，这是故意的 */
export function removeDoc(name) {
  const file = safeName(name);
  if (!CFG.allowDelete) {
    logEvent('doc-delete-blocked', { file, reason: 'herdocs.allowDelete 关着' });
    return { ok: false, reason: '删东西这一项在配置里是关着的（herdocs.allowDelete）' };
  }
  return { ok: false, reason: '还没实现，先别删' };
}

/** 当前生效的边界（给启动日志和审计用） */
export function boundary() {
  return {
    enabled: CFG.enabled,
    dir: DOC_DIR,
    logFile: LOG_FILE,
    allowWrite: CFG.allowWrite,
    allowOverwrite: CFG.allowOverwrite,
    allowDelete: CFG.allowDelete,
    maxFileBytes: CFG.maxFileBytes,
    maxFiles: CFG.maxFiles,
    formats: CFG.formats,
    keepHistory: CFG.keepHistory,
    usedFiles: countFiles(),
  };
}
