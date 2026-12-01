import { readFileSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { DeepSeekClient } from '../src/deepseek.js';

const config = loadConfig(); const logger = createLogger();
const llm = new DeepSeekClient({
  apiBase: config.deepseek.apiBase, apiKey: config.deepseek.apiKey, model: config.deepseek.model,
  maxTokens: 700, temperature: 0.2, thinking: false, timeoutMs: config.deepseek.timeoutMs, logger,
});

const rows = readFileSync('data/mind/people/10002/memories.jsonl','utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l));

const DIMS = ['身份背景','家庭','朋友','工作学习','游戏','技术项目','性格偏好','情绪状态','说话习惯','与她的关系','约定'];
const lines = rows.map((r) => `[${r.cat}] ${r.txt}`);

// 分 4 批归纳
const B = Math.ceil(lines.length / 4);
const rounds = [];
for (let i = 0; i < 4; i += 1) {
  const chunk = lines.slice(i * B, (i + 1) * B);
  if (!chunk.length) continue;
  const res = await llm.chat([
    { role:'system', content:'你在整理一个人的长期档案。只保留能长期成立的信息（身份、家庭、处境、爱好、性格、习惯、关系），一次性闲聊提问（如"他问某梗是什么""他问某软件怎么用"）一律丢掉。不推测，不抒情。' },
    { role:'user', content:`素材：\n${chunk.join('\n')}\n\n输出每行一条：\n维度|事实\n维度只能是：${DIMS.join(' ')}\n每条 35 字以内，最多 15 条。没东西就输出 NONE。` },
  ], { maxTokens: 700, temperature: 0.2 });
  const got = [];
  for (const ln of String(res.content||'').split(/\r?\n/)) {
    const m = /^[\s\-*·]*([^|｜]{1,8})[|｜]\s*(.+)$/.exec(ln.trim());
    if (!m) continue;
    if (!DIMS.includes(m[1].trim())) continue;
    const txt = m[2].replace(/^[\s\-*·]+/,'').trim();
    if (txt.length < 3) continue;
    got.push({ dim: m[1].trim(), txt });
  }
  console.log(`批 ${i+1} → ${got.length} 条`);
  rounds.push(...got);
}

// 合并去重
function grams(s){const t=s.replace(/[^\u4e00-\u9fff0-9a-z]/gi,'');const set=new Set();for(let i=0;i<t.length-1;i+=1)set.add(t.slice(i,i+2));return set;}
const merged=[];
for(const it of rounds){
  const A=grams(it.txt);
  const dup=merged.some((u)=>{const Bg=grams(u.txt);if(!A.size||!Bg.size)return false;let n=0;for(const g of A)if(Bg.has(g))n+=1;return n/Math.min(A.size,Bg.size)>=0.5;});
  if(!dup) merged.push(it);
}
console.log(`\n归纳 ${rounds.length} 条 → 去重 ${merged.length} 条`);

// 精编：再压一遍，每维度最多 4 条
const final = await llm.chat([
  { role:'system', content:'你在给一个人写档案定稿。把重复的合并，把泛泛的删掉，每条要具体、能当事实用。' },
  { role:'user', content:`素材：\n${merged.map(m=>`[${m.dim}] ${m.txt}`).join('\n')}\n\n输出每行一条：\n维度|事实\n维度只能是：${DIMS.join(' ')}\n总共最多 40 条，每个维度最多 4 条。` },
], { maxTokens: 900, temperature: 0.2 });

const profile = {};
for (const ln of String(final.content||'').split(/\r?\n/)) {
  const m = /^[\s\-*·]*([^|｜]{1,8})[|｜]\s*(.+)$/.exec(ln.trim());
  if (!m) continue;
  const dim = m[1].trim();
  if (!DIMS.includes(dim)) continue;
  const txt = m[2].replace(/^[\s\-*·]+/,'').trim();
  if (txt.length < 3) continue;
  profile[dim] = profile[dim] || [];
  if (profile[dim].length >= 4) continue;
  profile[dim].push(txt);
}

const total = Object.values(profile).reduce((a,b)=>a+b.length,0);
console.log(`\n定稿 ${total} 条`);
for (const [dim, list] of Object.entries(profile)) {
  console.log(`\n【${dim}】`);
  for (const x of list) console.log('  · ' + x);
}
writeFileSync('data/mind/people/10002/_profile-draft.json', JSON.stringify(profile,null,2),'utf8');
