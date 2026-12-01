import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decode } from 'silk-wasm';

const exec = promisify(execFile);
const FF = 'C:\\Users\\admin\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.1-full_build\\bin\\ffmpeg.exe';
const APPID = '<YOUR_VOLC_APPID>';
const TOKEN = '<YOUR_VOLC_ACCESS_TOKEN>';

const silkFile = 'data/voice/_probe.bin';
const buf = fs.readFileSync(silkFile);
console.log('silk 源', buf.length, 'B, 头:', buf.slice(0, 10).toString('latin1'));

const { data, duration } = await decode(buf, 24000);
console.log('解码长度', data.length, 'B, 时长', duration, 'ms');

const pcm = 'data/voice/_probe.pcm';
fs.writeFileSync(pcm, Buffer.from(data));
const wav = 'data/voice/_probe.wav';
await exec(FF, ['-y', '-loglevel', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', pcm, '-ar', '16000', '-ac', '1', wav]);
console.log('wav', fs.statSync(wav).size, 'B');

const b64 = fs.readFileSync(wav).toString('base64');
const reqId = crypto.randomUUID();
const headers = {
  'X-Api-App-Key': APPID,
  'X-Api-Access-Key': TOKEN,
  'X-Api-Resource-Id': 'volc.seedasr.auc',
  'X-Api-Request-Id': reqId,
  'Content-Type': 'application/json',
};
const sub = await fetch('https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit', {
  method: 'POST',
  headers: { ...headers, 'X-Api-Sequence': '-1' },
  body: JSON.stringify({ user: { uid: 'qqbot' }, audio: { format: 'wav', data: b64 }, request: { model_name: 'bigmodel', enable_itn: true, enable_punc: true } }),
});
console.log('submit', sub.status, sub.headers.get('x-api-status-code'));

for (let i = 0; i < 10; i++) {
  await new Promise((r) => setTimeout(r, 1200));
  const q = await fetch('https://openspeech.bytedance.com/api/v3/auc/bigmodel/query', { method: 'POST', headers, body: '{}' });
  const txt = await q.text();
  const code = q.headers.get('x-api-status-code');
  if (code === '20000000' && txt.includes('"text"')) {
    console.log('识别结果:');
    console.log(txt.slice(0, 800));
    break;
  }
  if (code && code !== '20000001' && code !== '20000002') {
    console.log('异常', code, txt.slice(0, 300));
    break;
  }
}
