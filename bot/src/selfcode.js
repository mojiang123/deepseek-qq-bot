/**
 * 她给自己写小功能：落盘在 src/selfmade/，写进来先过安检，再排队等人核。
 * 不自动加载、不自动执行——核过之后才接进代码。
 */

import { existsSync, mkdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { logEvent } from './selfFs.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SELF_DIR = join(HERE, 'selfmade');

/** 碰这些东西的一律不收：动系统、动进程、联网、读写盘、越界 */
const BANNED = [
  ['child_process', '调系统命令'],
  ['execSync', '调系统命令'],
  ['exec(', '调系统命令'],
  ['spawn(', '起外部进程'],
  ['eval(', '用 eval 拼代码'],
  ['new Function', '拼动态函数'],
  ['Function(', '拼动态函数'],
  ['require(', '动态加载'],
  ['import(', '动态加载'],
  ['process.exit', '关掉进程'],
  ['process.env', '读环境变量'],
  ['writeFileSync', '直接写盘'],
  ['readFileSync', '直接读盘'],
  ['unlinkSync', '删文件'],
  ['rmSync', '删文件'],
  ['renameSync', '改名'],
  ['fetch(', '对外联网'],
  ['http://', '对外联网'],
  ['https://', '对外联网'],
  ['WebSocket', '对外联网'],
  ['socket', '对外联网'],
  ['../..', '往上级目录跑'],
  ['node:fs', '直接动真文件系统（要存东西就走 selfFs）'],
  ["from 'fs'", '直接动文件系统（要存东西就走 selfFs）'],
];

export const SELF_RULE = [
  '【可以给自己写小功能】你缺个小本事（整格式、算时间差、拼一句话、做对照表这类），可以自己写。',
  '- 先写一行：[[自写 名字|一句话说清这功能干什么]]，紧跟着写一个 ```js 代码块。',
  '- 代码只导出函数或常量（export function / export const）；别联网、别调系统命令，碰了会直接被挡。',
  '- 要存东西（记个数、留草稿、攒表）：import { writeText, overwriteText, readText, listFiles } from \'../selfFs.js\'。都是同步的，别 await；readText(\'x.json\') 直接返回文本，没有就是空串；要改文件内容用 overwriteText（writeText 是往后追加）。它只动 data/selfmade/，每次读、写、列都记一行日志（logs/selfmade.jsonl）。别直接 node:fs。',
  '- 别用反引号和 ${} 拼字符串——那个反引号在 QQ 里会被吃掉，写出来就是坏的。用 "..." + n + "..." 这样拼。',
  '- 代码控制在 20 行以内、一条贴完，别分两条，长了会被截断。',
  '- 写进来不会马上生效，先落在 src/selfmade/ 等人核过再接。被挡的，你会收到一句原因。',
  '- 核过的会挂成 self_ 开头的工具（比如 self_secToText），你那边看得见就直接调，别心算。',
  '- 想确认自己身上到底挂了什么，写 [[我的功能]]，会把清单列给你。',
].join('\n');

/** 安检：返回挡下原因，没问题返回空串 */
export function scanSelfCode(code) {
  const src = String(code || '');
  if (!src.trim()) return '代码是空的';
  if (src.length > 20000) return '太长（超过 20000 字符）';
  const hit = BANNED.find(([k]) => src.includes(k));
  if (hit) return `里面有「${hit[0]}」，${hit[1]}这种我不接`;
  if (!/export\s+(async\s+)?(function|const|class|default)/.test(src)) {
    return '结尾没有导出（export function 或 export const），我接不上';
  }
  return '';
}

/**
 * 从回复里摘出 [[自写 名字|用途]] + 紧跟的代码块，正文里这两段都不外发。
 */
export function parseSelfCode(text) {
  const jobs = [];
  let body = String(text || '');
  body = body.replace(
    /\[\[\s*自写[：: ]{0,2}([^|\]\n]{1,20})(?:\|([^\]\n]{1,80}))?\]\]\s*(?:\r?\n)?\s*```[A-Za-z]*\r?\n([\s\S]*?)```/g,
    (_m, name, use, code) => {
      jobs.push({
        name: String(name || '').trim(),
        use: String(use || '').trim(),
        code: String(code || ''),
      });
      return '';
    },
  );
  // 只写了标记、后面没跟代码块的，也别把标记发出去
  body = body.replace(/\[\[\s*自写[^\]]*\]\]/g, '').replace(/\n{3,}/g, '\n\n');
  return { body, jobs };
}

/** 猜名字：从 export 出来的标识符取 */
export function guessName(code) {
  const m = /export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]*)/.exec(String(code || ''));
  return m ? m[1] : 'func';
}

/**
 * 宽松抓取：她经常不写标记、也不包 ```，直接甩一段 export 开头的代码。
 * 从行首的 export 起，到文本末尾，都当代码。
 */
export function grabLooseCode(text) {
  const t = String(text || '');
  const m = /(^|\n)[ \t]*export\s+(?:async\s+)?(?:function|const|class)\b/.exec(t);
  if (!m) return null;
  const start = m.index + m[1].length;
  let code = t.slice(start).trim();
  code = code.replace(/^```[A-Za-z]*[ \t]*\r?\n?/, '').replace(/```[ \t]*$/, '');
  if (code.length < 20) return null;
  if (!code.includes('{') || !code.includes('}')) return null;
  return code.trim();
}

/** 括号配不配平：跳过字符串和注释再数，避免误判 */
export function isBalanced(code) {
  const s = String(code || '');
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const stack = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      i += 1;
      while (i < s.length && s[i] !== q) {
        if (s[i] === '\\') i += 1;
        i += 1;
      }
      i += 1;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') stack.push(c);
    else if (pairs[c]) {
      if (stack.pop() !== pairs[c]) return false;
    }
    i += 1;
  }
  return stack.length === 0;
}

/** 她常在代码块尾巴上跟一句白话，写盘前把这种收尾剪掉（只剪末尾几行、必须带中文句末标点） */
function trimChatterTail(code) {
  const lines = String(code || '').split('\n');
  let removed = 0;
  while (lines.length > 1 && removed < 3) {
    const last = lines[lines.length - 1].trim();
    if (!last) {
      lines.pop();
      continue;
    }
    const looksCode =
      /[;{})(\]*]$/.test(last) || last.startsWith('//') || last.startsWith('export') || last.startsWith('import');
    if (!looksCode && /[\u4e00-\u9fa5]/.test(last) && /[。？！]/.test(last)) {
      lines.pop();
      removed += 1;
      continue;
    }
    break;
  }
  return lines.join('\n').trim();
}

/** 存盘：安检过了才写，写进 selfmade/，同时记进待核清单 */
export function saveSelfCode({ name, use, code, scope = '', who = '' }) {
  const safe =
    String(name || '')
      .replace(/[^\u4e00-\u9fa5A-Za-z0-9_-]/g, '')
      .slice(0, 20) || 'func';
  const cleanCode = trimChatterTail(code);
  const reason = scanSelfCode(cleanCode);
  if (reason) {
    logEvent('code-rejected', { name: safe, reason });
    return { ok: false, reason };
  }

  if (!existsSync(SELF_DIR)) mkdirSync(SELF_DIR, { recursive: true });
  const jsFile = join(SELF_DIR, `${safe}.js`);
  const mdFile = join(SELF_DIR, `${safe}.md`);
  const at = new Date().toISOString();
  const head = [
    '/**',
    ` * 她自己写的小功能：${safe}`,
    ` * 用途：${use || '（没说）'}`,
    ` * 来源：${scope || '?'} / ${who || '?'}`,
    ` * 写入：${at}`,
    ' * 状态：待核（核过才接进代码，别指望它自动生效）',
    ' */',
    '',
  ].join('\n');
  writeFileSync(jsFile, `${head}${cleanCode}\n`, 'utf8');
  writeFileSync(
    mdFile,
    `# ${safe}\n\n- 用途：${use || '（没说）'}\n- 来源：${scope || '?'} / ${who || '?'}\n- 写入：${at}\n- 代码：${safe}.js\n- 状态：待核\n`,
    'utf8',
  );
  appendFileSync(join(SELF_DIR, '待核.txt'), `${at} | ${safe} | ${use || '-'} | ${scope} | ${who}\n`, 'utf8');
  logEvent('code-dropped', { name: safe, file: `${safe}.js`, chars: cleanCode.length, scope, who });
  return { ok: true, file: jsFile, note: mdFile };
}

/** 给核查用：列出还没核的 */
export function listPending() {
  const p = join(SELF_DIR, '待核.txt');
  if (!existsSync(p)) return [];
  try {
    return String(readFileSync(p, 'utf8') || '')
      .split('\n')
      .filter((l) => l.trim());
  } catch {
    return [];
  }
}

/* ---------------- 核过之后：注册成能真跑的本事 ---------------- */

const ENABLED_FILE = () => join(SELF_DIR, 'enabled.json');
const loadedMods = new Map();

/** 已核清单（人手工写进来的，才是真能跑的） */
export function listEnabled() {
  const p = ENABLED_FILE();
  if (!existsSync(p)) return [];
  try {
    const arr = JSON.parse(readFileSync(p, 'utf8'));
    return Array.isArray(arr) ? arr.filter((x) => x && x.name) : [];
  } catch {
    return [];
  }
}

/** 核过一件：记进 enabled.json（谁核的、什么时候、用途） */
export function enableSelfCode({ name, file, use = '', by = '人核' }) {
  if (!name) return { ok: false, reason: '名字是空的' };
  const fileName = file || `${name}.js`;
  if (!existsSync(join(SELF_DIR, fileName))) {
    return { ok: false, reason: `没找到 ${fileName}` };
  }
  const list = listEnabled().filter((x) => x.name !== name);
  list.push({ name, file: fileName, use, by, enabledAt: new Date().toISOString() });
  if (!existsSync(SELF_DIR)) mkdirSync(SELF_DIR, { recursive: true });
  writeFileSync(ENABLED_FILE(), JSON.stringify(list, null, 2), 'utf8');
  logEvent('enabled', { name, file: fileName, by });
  return { ok: true, list };
}

/** 读一个自写文件里导出了哪些函数（同步正则，够用） */
export function listExports(fileName) {
  try {
    const src = readFileSync(join(SELF_DIR, fileName), 'utf8');
    const names = [];
    const re = /export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g;
    let m;
    while ((m = re.exec(src))) names.push(m[1]);
    const re2 = /export\s+const\s+([A-Za-z_$][\w$]*)\s*=/g;
    while ((m = re2.exec(src))) names.push(m[1]);
    return names;
  } catch {
    return [];
  }
}

/** 真跑一次：只认 enabled.json 里的，别的一律不给跑 */
export async function runSelfCode(name, input = '', fnName = '') {
  const item = listEnabled().find((x) => x.name === name);
  if (!item) {
    logEvent('run-blocked', { name, reason: '没核过' });
    return `「${name}」还没核过，我这边不能跑`;
  }
  const cached = loadedMods.get(name);
  let mod = cached;
  if (!mod || (fnName && typeof mod[fnName] !== 'function')) {
    try {
      // 指定了函数就强制重新读一次模块，避免缓存里拿不到新导出的名字
      mod = await import(`${pathToFileURL(join(SELF_DIR, item.file)).href}?t=${Date.now()}`);
      loadedMods.set(name, mod);
    } catch (err) {
      logEvent('run-load-fail', { name, error: err.message });
      return `「${name}」加载失败：${err.message}`;
    }
  }
  const fn =
    fnName && typeof mod[fnName] === 'function'
      ? mod[fnName]
      : typeof mod.default === 'function'
        ? mod.default
        : Object.values(mod).find((v) => typeof v === 'function');
  if (!fn) {
    logEvent('run-no-fn', { name, fnName });
    return `「${name}」里没找到能调用的函数${fnName ? `（${fnName}）` : ''}`;
  }
  const startedAt = Date.now();
  try {
    const out = await fn(String(input ?? ''));
    const text = typeof out === 'string' ? out : JSON.stringify(out);
    logEvent('run', {
      name,
      fn: fnName || fn.name || '',
      inputChars: String(input ?? '').length,
      outChars: text.length,
      ms: Date.now() - startedAt,
    });
    return text;
  } catch (err) {
    logEvent('run-fail', { name, fnName, error: err.message });
    return `「${name}」跑的时候出错了：${err.message}`;
  }
}
