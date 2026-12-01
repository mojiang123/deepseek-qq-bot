// 把 state.json 翻成人话，直接印在终端。只看不改。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] || 'D:\\QQBot\\bot';
const statePath = join(root, 'data', 'mind', 'index', 'state.json');
const st = JSON.parse(readFileSync(statePath, 'utf8').replace(/^\uFEFF/, ''));

const when = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '?';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const scopeName = (key, sc) => {
  if (key.startsWith('p:')) {
    const who = sc.members?.[key.slice(2)]?.name || Object.values(sc.people || {})[0]?.name || '';
    return `私聊 · ${who || key.slice(2)}（${key.slice(2)}）`;
  }
  return `群 ${key.slice(2)}`;
};

const lines = [];
lines.push(`记忆快照：${statePath}`);
lines.push('');

for (const [key, sc] of Object.entries(st.scopes || {})) {
  const members = Object.keys(sc.members || {}).length;
  const notes = sc.notes || [];
  const promises = sc.promises || [];
  const head = scopeName(key, sc);
  lines.push('='.repeat(46));
  lines.push(head + (key.startsWith('g:') ? `   名单 ${members} 人` : ''));
  lines.push(`记得 ${notes.length} 件 · 应下 ${promises.length} 件`);
  lines.push('');

  if (notes.length) {
    lines.push('记得的事：');
    for (const n of notes.slice(-12)) {
      lines.push(`  · ${when(n.at)}  ${n.who ? n.who + '：' : ''}${n.txt}`);
    }
    if (notes.length > 12) lines.push(`  · （更早的 ${notes.length - 12} 件略）`);
    lines.push('');
  }

  if (promises.length) {
    lines.push('应下的：');
    for (const q of promises) {
      lines.push(`  · ${when(q.at)}  ${q.who || ''}：${q.what}  【${q.state === 'open' ? '还没做' : '已了'}】`);
    }
    lines.push('');
  }

  // 有印象/有温度的人，才值得列（people 的键就是名字）
  const known = Object.entries(sc.people || {}).filter(([, p]) => p.imp || (p.warmth || 0) > 0);
  if (known.length) {
    lines.push('对这几个人有印象：');
    for (const [name, p] of known) {
      const kd = Object.keys(sc.members || {}).find((u) => sc.members[u].name === name);
      lines.push(`  · ${name}${kd ? `（${kd}）` : ''}  熟 ${Number(p.warmth || 0).toFixed(1)}  ${p.imp ? '「' + p.imp + '」' : ''}`);
    }
    lines.push('');
  }
  if (sc.digest) lines.push(`每日摘要：${sc.digest}`, '');
}

// 落盘账本里的条数（比 state 更权威）
let journal = 0;
try {
  const dir = join(root, 'data', 'mind', 'notes');
  journal = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).length;
} catch {}

lines.push('='.repeat(46));
lines.push(`落盘账本：data/mind/notes 下 ${journal} 个文件（断电重启靠它们补齐）`);

console.log(lines.join('\n'));
