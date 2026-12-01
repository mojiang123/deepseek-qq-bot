#!/usr/bin/env node
/** 看她脑子里那一段：logs\think.jsonl → 人能读的样子
 *  用法：node scripts/show-think.mjs [条数] [群号或QQ]
 */

import { existsSync, readFileSync } from 'node:fs';

const n = Math.max(1, Math.min(50, Number(process.argv[2]) || 5));
const only = String(process.argv[3] || '').trim();
const file = 'logs/think.jsonl';

if (!existsSync(file)) {
  console.log('\n还没有思考存档。她下次开口之后，这里就会出现"想了什么、最后说了什么"。\n');
  process.exit(0);
}

let rows = readFileSync(file, 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  })
  .filter(Boolean);

if (only) rows = rows.filter((r) => String(r.scope || '').includes(only) || String(r.where || '').includes(only));
rows = rows.slice(-n);

if (!rows.length) {
  console.log(`\n最近的记录里没有${only ? `「${only}」` : ''}的。\n`);
  process.exit(0);
}

console.log(`\n她在想什么（最近 ${rows.length} 次，取自 logs\\think.jsonl）\n`);
for (const r of rows) {
  console.log('─'.repeat(60));
  console.log(`时间  ${r.t}`);
  console.log(`地方  ${r.where}${r.who ? `　对 ${r.who}` : ''}`);
  if (r.heard) console.log(`听见  ${r.heard}`);
  console.log('');
  console.log('【心里的过程】');
  console.log(
    String(r.think || '')
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n'),
  );
  console.log('');
  console.log(`【说出口的】${r.reply}`);
  console.log('');
}
