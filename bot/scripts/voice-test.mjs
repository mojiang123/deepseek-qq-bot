import { synthesize } from '../src/hervoice.js';

const cfg = {
  provider: 'volc',
  appId: '<YOUR_VOLC_APPID>',
  accessToken: '<YOUR_VOLC_ACCESS_TOKEN>',
  resourceId: 'seed-tts-2.0',
  speaker: 'zh_female_vv_uranus_bigtts',
  dir: 'data/voice',
  maxChars: 120,
  timeoutMs: 25000,
  fallback: false,
};

const r = await synthesize('主人，我这嗓子换成火山的了，你听听是不是顺耳多了。', cfg);
console.log(r);
