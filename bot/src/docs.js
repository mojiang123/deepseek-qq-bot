/**
 * 她看文件：QQ 里发过来的文档，下载下来、认出类型、抽出文字给她看。
 * 纯内置模块，不装依赖。只读，不执行，不落盘。
 */

import { inflateRawSync, inflateSync } from 'node:zlib';

const MAX_BYTES = 12 * 1024 * 1024;
const MAX_CHARS = 9000;
const TEXT_EXT = [
  'txt', 'md', 'markdown', 'json', 'jsonl', 'csv', 'tsv', 'log', 'yml', 'yaml', 'ini', 'conf',
  'xml', 'html', 'htm', 'js', 'mjs', 'cjs', 'ts', 'py', 'java', 'c', 'h', 'cpp', 'cs', 'go', 'rs',
  'sh', 'bat', 'ps1', 'sql', 'toml',
];

/** 从消息段里挑出文件段（OneBot v11 的 file 段） */
export function fileSegmentsOf(segments = []) {
  return (segments || [])
    .filter((s) => s && s.type === 'file')
    .map((s) => {
      const d = s.data || {};
      return {
        url: String(d.url || ''),
        fileId: String(d.file_id || ''),
        fileHash: String(d.file_hash || ''),
        busid: d.busid,
        size: Number(d.file_size || d.size || 0) || 0,
        name: String(d.file_name || d.name || d.file || '').trim(),
      };
    })
    .filter((f) => f.url || f.fileId);
}

function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

/** 用 zip 头尾把条目读出来（docx/xlsx/pptx 都是 zip） */
export function readZipEntries(buf) {
  const entries = [];
  // 找 EOCD（从尾部往前扫，最多 64KB）
  let eocd = -1;
  const tailStart = Math.max(0, buf.length - 65536);
  for (let i = buf.length - 22; i >= tailStart; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return entries;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i += 1) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    const next = off + 46 + nameLen + extraLen + commentLen;
    try {
      if (localOff + 30 <= buf.length && buf.readUInt32LE(localOff) === 0x04034b50) {
        const lNameLen = buf.readUInt16LE(localOff + 26);
        const lExtraLen = buf.readUInt16LE(localOff + 28);
        const dataStart = localOff + 30 + lNameLen + lExtraLen;
        const dataEnd = dataStart + csize;
        if (dataEnd <= buf.length && csize > 0) {
          const raw = buf.subarray(dataStart, dataEnd);
          let data = null;
          if (method === 0) data = raw;
          else if (method === 8) data = inflateRawSync(raw);
          if (data) entries.push({ name, data });
        }
      }
    } catch {
      /* 单个条目坏了不影响别的 */
    }
    off = next;
  }
  return entries;
}

function unescapeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function xmlToText(xml, { paragraphTag = 'w:p' } = {}) {
  let s = String(xml || '');
  // 段落转换行，单元格转换行
  s = s.replace(new RegExp(`</${paragraphTag}>`, 'g'), '\n');
  s = s.replace(/<\/w:tr>/g, '\n');
  // 去标签
  s = s.replace(/<[^>]+>/g, '');
  s = unescapeXml(s);
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

function docxText(buf) {
  const entries = readZipEntries(buf);
  const doc = entries.find((e) => e.name === 'word/document.xml');
  if (!doc) return '';
  return xmlToText(doc.data.toString('utf8'));
}

function xlsxText(buf) {
  const entries = readZipEntries(buf);
  const shared = entries.find((e) => e.name === 'xl/sharedStrings.xml');
  const strings = [];
  if (shared) {
    const ssXml = shared.data.toString('utf8');
    const siRe = /<si>([\s\S]*?)<\/si>/g;
    let sm;
    while ((sm = siRe.exec(ssXml))) {
      const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g;
      let tm;
      let joined = '';
      while ((tm = tRe.exec(sm[1]))) joined += unescapeXml(tm[1]);
      strings.push(joined);
    }
  }
  const sheet = entries
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name))[0];
  if (!sheet) return '';
  const xml = sheet.data.toString('utf8');
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const cells = [];
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cm;
    while ((cm = cellRe.exec(rm[1]))) {
      const attrs = cm[1];
      const body = cm[2];
      const t = (/t="([^"]+)"/.exec(attrs) || [])[1] || '';
      const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
      if (t === 's' && vMatch) {
        const idx = Number(vMatch[1]);
        cells.push(strings[idx] ?? '');
      } else if (vMatch) {
        cells.push(unescapeXml(vMatch[1]));
      } else {
        const inline = /<is>([\s\S]*?)<\/is>/.exec(body);
        cells.push(inline ? xmlToText(inline[1]) : '');
      }
    }
    if (cells.some((c) => c !== '')) rows.push(cells.join(' | '));
  }
  return rows.join('\n');
}

function pptxText(buf) {
  const entries = readZipEntries(buf);
  const slides = entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name))
    .sort((a, b) => Number(a.name.match(/\d+/)[0]) - Number(b.name.match(/\d+/)[0]));
  return slides
    .map((s, i) => `第 ${i + 1} 页\n${xmlToText(s.data.toString('utf8'), { paragraphTag: 'a:p' })}`)
    .join('\n\n');
}

/** PDF：只做尽力而为的解压+抽字；中文 CID 字体抽不出来就认输，别硬编 */
function pdfText(buf) {
  const out = [];
  const s = buf.toString('latin1');
  const re = /stream\r?\n?([\s\S]*?)endstream/g;
  let m;
  while ((m = re.exec(s))) {
    const chunk = m[1];
    if (!chunk || chunk.length < 20) continue;
    let decoded = null;
    try {
      decoded = inflateSync(Buffer.from(chunk, 'latin1'));
    } catch {
      continue;
    }
    const text = decoded.toString('latin1');
    const parts = [];
    const tRe = /\((?:\\.|[^\\)])*\)\s*Tj|\[((?:\((?:\\.|[^\\)])*\)|-[0-9.]+|[^\]])*)\]\s*TJ/g;
    let tm;
    while ((tm = tRe.exec(text))) {
      const raw = tm[0];
      const inner = raw.replace(/\s*(Tj|TJ)$/, '');
      const pieces = inner.match(/\((?:\\.|[^\\)])*\)/g) || [];
      for (const p of pieces) {
        const body = p.slice(1, -1).replace(/\\([()\\])/g, '$1');
        parts.push(body);
      }
    }
    if (parts.length) out.push(parts.join(''));
  }
  const joined = out.join('\n').replace(/[ \t]{2,}/g, ' ').trim();
  // 中文 PDF 抽出来常是 0x00/乱码，这里做个质量判断
  const cjk = (joined.match(/[\u4e00-\u9fff]/g) || []).length;
  if (joined.length < 40 || (cjk === 0 && joined.length < 200)) return '';
  return joined;
}

function plainText(buf) {
  let text = buf.toString('utf8');
  const bad = (text.match(/\ufffd/g) || []).length;
  if (bad > text.length * 0.05 && text.length > 0) {
    try {
      text = new TextDecoder('gbk').decode(buf);
    } catch {
      /* 没有 gbk 就还是 utf8 */
    }
  }
  return text;
}

/** 认类型 + 抽文本。返回 {kind, text, note} */
export function readDocument(buf, name = '') {
  const ext = extOf(name);
  const size = buf.length;
  const head = buf.subarray(0, 8);
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const isPdf = buf.subarray(0, 5).toString('latin1') === '%PDF-';

  let kind = ext || 'unknown';
  let text = '';
  let note = '';

  if (ext === 'docx' || (isZip && ext === '')) {
    kind = 'docx';
    text = docxText(buf);
  } else if (ext === 'xlsx' || ext === 'xlsm') {
    kind = 'xlsx';
    text = xlsxText(buf);
  } else if (ext === 'pptx') {
    kind = 'pptx';
    text = pptxText(buf);
  } else if (isPdf || ext === 'pdf') {
    kind = 'pdf';
    text = pdfText(buf);
    if (!text) note = 'PDF 里的字是嵌字体/图片，我这边抽不出正文';
  } else if (TEXT_EXT.includes(ext) || ext === '') {
    kind = ext || 'text';
    text = plainText(buf);
  } else if (isZip) {
    kind = ext || 'zip';
    const entries = readZipEntries(buf);
    text = entries
      .filter((e) => TEXT_EXT.includes(extOf(e.name)) || e.name.endsWith('/'))
      .slice(0, 20)
      .map((e) => `--- ${e.name} ---\n${plainText(e.data).slice(0, 1500)}`)
      .join('\n\n');
    note = text ? '这是压缩包，只挑了里面的文本文件看' : '压缩包里没找到能读的文本';
  } else {
    kind = ext || 'unknown';
    note = `这个格式（${kind}）我还读不了`;
  }

  const trimmed = String(text || '').trim();
  const over = trimmed.length > MAX_CHARS;
  return {
    kind,
    size,
    text: over ? trimmed.slice(0, MAX_CHARS) : trimmed,
    chars: Math.min(trimmed.length, MAX_CHARS),
    truncated: over,
    note,
  };
}

async function fetchBytes(url, { timeoutMs = 25000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len && len > MAX_BYTES) throw new Error(`文件太大（${Math.round(len / 1024)}KB）`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error(`文件太大（${Math.round(buf.length / 1024)}KB）`);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

function humanSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

/**
 * 把她收到的文件段变成可读文本。
 * 返回 { blocks: string[], notes: string[] }，blocks 直接拼进用户消息。
 */
export async function readFileSegments(files, { logger, maxFiles = 2, resolveUrl } = {}) {
  const blocks = [];
  const notes = [];
  for (const f of (files || []).slice(0, maxFiles)) {
    const label = f.name || '文件';
    let url = f.url;
    if (!url && f.fileId && resolveUrl) {
      try {
        url = await resolveUrl(f);
        if (url) logger?.info?.(`[文件] ${label} 用 file_id 换到了下载链接`);
      } catch (err) {
        logger?.warn?.(`[文件] ${label} 换下载链接失败：${err.message}`);
        notes.push(`${label}：协议端换不到下载链接（${err.message}）`);
        continue;
      }
    }
    if (!url) {
      notes.push(`${label}：协议端没给下载链接，我拿不到`);
      logger?.warn?.(`[文件] ${label} 没有 url（file_id=${f.fileId || '空'}）`);
      continue;
    }
    try {
      const buf = await fetchBytes(url);
      const doc = readDocument(buf, label);
      logger?.info?.(
        `[文件] ${label} ${humanSize(doc.size)} → ${doc.kind} 抽出 ${doc.chars} 字${doc.truncated ? '（截断）' : ''}${doc.note ? `｜${doc.note}` : ''}`,
      );
      if (doc.text) {
        blocks.push(
          `【这是 ${label} 里的正文｜${doc.kind}｜${humanSize(doc.size)}${doc.truncated ? '，只读到了前半段' : ''}】\n${doc.text}`,
        );
      } else {
        notes.push(`${label}：${doc.note || '没抽出正文'}`);
      }
    } catch (err) {
      logger?.warn?.(`[文件] ${label} 下载/解析失败：${err.message}`);
      notes.push(`${label}：打不开（${err.message}）`);
    }
  }
  return { blocks, notes };
}
