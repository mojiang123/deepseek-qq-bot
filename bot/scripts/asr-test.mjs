import fs from 'node:fs';
import crypto from 'node:crypto';

const APPID = '<YOUR_VOLC_APPID>';
const TOKEN = '<YOUR_VOLC_ACCESS_TOKEN>';
const file = process.argv[2] || 'data/voice/20261201-221404-1e3984.mp3';
const fmt = file.endsWith('.mp3') ? 'mp3' : file.endsWith('.wav') ? 'wav' : 'amr';
const b64 = fs.readFileSync(file).toString('base64');
const rid = 'volc.seedasr.auc';
const reqId = crypto.randomUUID();

const base = {
  'X-Api-App-Key': APPID,
  'X-Api-Access-Key': TOKEN,
  'X-Api-Resource-Id': rid,
  'X-Api-Request-Id': reqId,
  'Content-Type': 'application/json',
};

console.log(`提交 ${file} (${fmt}, ${Math.round(fs.statSync(file).size / 1024)}KB)`);
const sub = await fetch('https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit', {
  method: 'POST',
  headers: { ...base, 'X-Api-Sequence': '-1' },
  body: JSON.stringify({
    user: { uid: 'qqbot' },
    audio: { format: fmt, data: b64 },
    request: { model_name: 'bigmodel', enable_itn: true, enable_punc: true, show_utterances: false },
  }),
});
console.log('submit HTTP', sub.status, '| status-code', sub.headers.get('x-api-status-code'), '| msg', sub.headers.get('x-api-message'));

let out = null;
for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 1200));
  const q = await fetch('https://openspeech.bytedance.com/api/v3/auc/bigmodel/query', {
    method: 'POST',
    headers: base,
    body: JSON.stringify({}),
  });
  const code = q.headers.get('x-api-status-code');
  const txt = await q.text();
  console.log(`query#${i + 1} HTTP ${q.status} code=${code}`);
  if (code && code !== '20000001' && code !== '20000002') {
    out = txt;
    break;
  }
  if (txt && txt.includes('"text"')) {
    out = txt;
    break;
  }
}
console.log('--- 结果 ---');
console.log((out || '').slice(0, 1200));
