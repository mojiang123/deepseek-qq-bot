import fs from 'node:fs';
import { sing } from '../src/hervoice.js';
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')).hervoice || {};
const prompt = '用一位年轻女声演唱，童谣清唱，轻柔童声。要真唱出来，有旋律、有起伏，不要念白。歌词是：“一闪一闪亮晶晶，满天都是小星星，挂在天上放光明，好像许多小眼睛”。';
const r = await sing(prompt, cfg);
console.log(JSON.stringify(r));
