// 测：直接把别人的歌词喂给音频生成，能不能唱出来
import fs from 'node:fs';
import { sing } from '../src/hervoice.js';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')).hervoice || {};
const prompt =
  '用一位年轻女声演唱，温柔抒情，有旋律有起伏，要真的唱出来，不要念白。歌词是：“故事的小黄花 从出生那年就飘着 童年的荡秋千 随记忆一直晃到现在”。';
const r = await sing(prompt, cfg);
console.log(JSON.stringify(r));
