import fs from 'node:fs';
import { DeepSeekClient } from '../src/deepseek.js';
import { TOOL_LIST, runTool } from '../src/tools.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));

const logger = { info: (...a) => console.log('[log]', ...a), warn: (...a) => console.log('[warn]', ...a) };

const llm = new DeepSeekClient({
  apiBase: cfg.deepseek.apiBase,
  apiKey: cfg.deepseek.apiKey,
  model: cfg.deepseek.model,
  maxTokens: 300,
  temperature: cfg.deepseek.temperature,
  thinking: cfg.deepseek.thinking,
  timeoutMs: 60000,
  logger,
});

const d = new Date();
const week = '日一二三四五六'[d.getDay()];
const h = d.getHours();
const period =
  h < 5 ? '凌晨' : h < 8 ? '早上' : h < 12 ? '上午' : h < 14 ? '中午' : h < 18 ? '下午' : h < 23 ? '晚上' : '深夜';
const timeLine = `[现在] ${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${week} ${String(
  h,
).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}（${period}）`;

const SENSE_RULE = [
  '【自己去看】你身上带着眼睛，不用等人喂：天气、热搜、新闻、行情、汇率、打开网页、算账，你自己动手就能看见。',
  '- 问到眼下的事、你不确定的事、可能已经变了的事，先看一眼再开口，别张口就"我不知道""我查不了"。',
  '- 看见了就当自己刚知道，说"我刚瞄了一眼""今天外面挺晒的"这种话。不许说"根据搜索结果""查询显示""为您查到""据我所知"。',
  '- 只挑对方用得上的那一两句讲，别把看到的一整页念出来；别提链接，别提"共找到几条"。',
  '- 没看成、看不明白就照实说没看清，别拿个数字硬编。',
  '- 人家就是闲聊、问你的感受，那就别翻，正常聊。',
].join('\n');

const system = [cfg.deepseek.systemPrompt, timeLine, SENSE_RULE].join('\n\n');

const questions = [
  '上海现在多少度，出门要不要穿外套',
  '今天有什么新闻',
  '帮我算一下 398*12 是多少',
  '比特币现在多少钱一个',
  '你最近怎么老不回我，在忙啥呢',
];

for (const q of questions) {
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: q },
  ];
  const t = Date.now();
  const res = await llm.chat(messages, {
    tools: TOOL_LIST,
    execute: (name, args) => runTool(name, args, { logger }),
    maxToolRounds: 3,
  });
  console.log(`\n>> 问：${q}`);
  console.log(`>> 答（${res.toolRounds || 0}次翻看，${Date.now() - t}ms）：\n${res.content}`);
}
