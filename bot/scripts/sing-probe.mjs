// 验一下 hervoice.sing 的完整链路（生成 → 转 amr）
import fs from 'node:fs';
import { sing } from '../src/hervoice.js';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')).hervoice || {};
const r = await sing(
  '用一位年轻女声演唱，温柔轻快。要真唱出来，有旋律、有起伏，不要念白。歌词是：“你笑起来像今晚的月亮，我把烦心事都丢在风里”。',
  cfg,
);
console.log(JSON.stringify(r));
