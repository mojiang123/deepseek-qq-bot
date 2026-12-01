import fs from 'node:fs';
import path from 'node:path';
import { synthesize } from '../src/hervoice.js';

const cfgBase = {
  provider: 'volc',
  appId: '<YOUR_VOLC_APPID>',
  accessToken: '<YOUR_VOLC_ACCESS_TOKEN>',
  resourceId: 'seed-tts-2.0',
  dir: 'data/voice/_cmp2',
  maxChars: 120,
  timeoutMs: 25000,
  fallback: false,
};

const TEXT = '主人，灯我给你关了，别又熬到后半夜。明天九点体检，记得空着肚子。';

const VOICES = [
  ['清新女生', 'zh_female_qingxinnvsheng_uranus_bigtts'],
  ['甜美校园', 'zh_female_tianmeixiaoyuan_uranus_bigtts'],
  ['爽快思思', 'zh_female_shuangkuaisisi_uranus_bigtts'],
  ['甜美桃子', 'zh_female_tianmeitaozi_uranus_bigtts'],
  ['可爱女生', 'saturn_zh_female_keainvsheng_tob'],
];

const out = [];
for (const [label, voice] of VOICES) {
  const r = await synthesize(TEXT, { ...cfgBase, speaker: voice });
  const mp3 = r.ok ? r.path.replace(/\.amr$/, '.mp3') : null;
  const has = mp3 && fs.existsSync(mp3);
  out.push({ label, voice, ok: r.ok, reason: r.reason || '', ms: r.ms || 0, mp3: has ? path.resolve(mp3) : null });
}

for (const o of out) console.log(o);
