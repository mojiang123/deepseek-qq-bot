import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { DeepSeekClient } from '../src/deepseek.js';

const config = loadConfig();
const logger = createLogger();
const llm = new DeepSeekClient({
  apiBase: config.deepseek.apiBase, apiKey: config.deepseek.apiKey, model: config.deepseek.model,
  maxTokens: 500, temperature: 0.25, thinking: false, timeoutMs: config.deepseek.timeoutMs, logger,
});

const rows = readFileSync('data/mind/private/dialogue-2026-10.jsonl', 'utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l));
const clean = (s) => String(s)
  .replace(/[^\u4e00-\u9fff0-9a-zA-Z，。！？、：；“”‘’（）《》—…·\n]/g, ' ')
  .replace(/[ \t]{2,}/g, ' ').trim();

// 带语境：他的每句话后面跟一段她的回应开头，作为背景线索（不提炼她的话）
const items = [];
for (let i = 0; i < rows.length; i += 1) {
  if (rows[i].r !== 'user') continue;
  const t = clean(rows[i].x);
  if (t.length < 2) continue;
  let ctx = '';
  for (let j = i + 1; j < Math.min(i + 4, rows.length); j += 1) {
    if (rows[j].r === 'her') { ctx = clean(rows[j].x).slice(0, 50); break; }
  }
  items.push({ ts: rows[i].t, t, ctx });
}
console.log(`他的有效发言 ${items.length} 条`);

// 按时间断档切块（45 分钟），块内再按 450 字切
const blocks = [];
let cur = [], size = 0, last = 0;
for (const it of items) {
  const ms = new Date(it.ts).getTime();
  const gap = last ? ms - last : 0;
  const line = `${it.t}${it.ctx ? `　→她:${it.ctx}` : ''}`;
  if (cur.length && (gap > 45 * 60 * 1000 || size + line.length > 450)) {
    blocks.push(cur); cur = []; size = 0;
  }
  cur.push({ ts: it.ts, line });
  size += line.length;
  last = ms;
}
if (cur.length) blocks.push(cur);
console.log(`切成 ${blocks.length} 段`);

const CATS = ['身份', '家人', '朋友', '工作', '学习', '游戏', '技术', '偏好', '情绪', '约定', '其他'];
const all = [];
for (let i = 0; i < blocks.length; i += 1) {
  const body = blocks[i].map((b) => b.line).join('\n');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await llm.chat([
        { role: 'system', content: '你在给一个人建私人档案，只记录他亲口说过的、可核实的事实。不推测、不抒情、不评价。每条 30 字以内，尽量保留名字、数字、地点、时间、游戏名、软件名这些细节。' },
        { role: 'user', content: `下面是他和聊天机器人一段对话里他说的话（→她 后面是对方的回应，仅供理解上下文，不要记录对方说的话）：\n${body}\n\n输出格式，每行一条，最多 10 行：\n类别|事实\n类别只能是：${CATS.join(' ')}\n没有可记的就只输出 NONE。` },
      ], { maxTokens: 500, temperature: 0.25 });
      const got = [];
      for (const line of String(res.content || '').split(/\r?\n/)) {
        const m = /^[\s\-*·]*([^|｜]{1,6})[|｜]\s*(.+)$/.exec(line.trim());
        if (!m) continue;
        const cat = m[1].trim();
        const txt = m[2].replace(/^[\s\-*·]+/, '').trim();
        if (!CATS.includes(cat) || txt.length < 3 || txt.length > 60) continue;
        got.push({ cat, txt, at: blocks[i][0].ts });
      }
      all.push(...got);
      console.log(`段 ${i + 1}/${blocks.length} → ${got.length} 条`);
      break;
    } catch (err) {
      if (attempt === 1) console.log(`段 ${i + 1} 失败：${err.message.slice(0, 40)}`);
    }
  }
}

function grams(s) {
  const t = s.replace(/[^\u4e00-\u9fff0-9a-z]/gi, '');
  const set = new Set();
  for (let i = 0; i < t.length - 1; i += 1) set.add(t.slice(i, i + 2));
  return set;
}
const uniq = [];
for (const it of all) {
  const A = grams(it.txt);
  const dup = uniq.some((u) => {
    const B = grams(u.txt);
    if (!A.size || !B.size) return false;
    let n = 0;
    for (const g of A) if (B.has(g)) n += 1;
    return n / Math.min(A.size, B.size) >= 0.55;
  });
  if (!dup) uniq.push(it);
}
console.log(`\n原始 ${all.length} 条，去重后 ${uniq.length} 条`);
const byCat = {};
for (const u of uniq) byCat[u.cat] = (byCat[u.cat] || 0) + 1;
console.log('分类：' + Object.entries(byCat).map(([k, v]) => `${k}${v}`).join(' '));

const out = uniq.map((u, i) => ({ id: `m${String(i + 1).padStart(3, '0')}`, cat: u.cat, txt: u.txt, at: u.at, src: 'private-2026-10' }));
mkdirSync('data/mind/people/10002', { recursive: true });
writeFileSync('data/mind/people/10002/memories.jsonl', out.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8');
writeFileSync('data/mind/people/10002/_draft.json', JSON.stringify(out, null, 2), 'utf8');
console.log('\n已落盘 data/mind/people/10002/memories.jsonl');
console.log('\n=== 抽样 25 条 ===');
for (const o of uniq.slice(0, 25)) console.log(`[${o.cat}] ${o.txt}`);
