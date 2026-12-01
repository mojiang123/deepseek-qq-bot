import fs from 'node:fs';
import crypto from 'node:crypto';

const APPID = '<YOUR_VOLC_APPID>';
const TOKEN = '<YOUR_VOLC_ACCESS_TOKEN>';
const mp3 = process.argv[2] || 'data/voice/20261201-221404-1e3984.mp3';
const data = fs.readFileSync(mp3).toString('base64');

const URLS = {
  flash: 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
  submit: 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit',
};
const RIDS = ['volc.bigasr.auc_turbo', 'volc.bigasr.auc', 'volc.bigasr.sauc.duration'];

for (const rid of RIDS) {
  const rid2 = crypto.randomUUID();
  try {
    const res = await fetch(URLS.flash, {
      method: 'POST',
      headers: {
        'X-Api-App-Key': APPID,
        'X-Api-Access-Key': TOKEN,
        'X-Api-Resource-Id': rid,
        'X-Api-Request-Id': rid2,
        'X-Api-Sequence': '-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        user: { uid: 'qqbot' },
        audio: { format: 'mp3', data },
        request: { model_name: 'bigmodel', enable_itn: true, enable_punc: true },
      }),
    });
    const text = await res.text();
    console.log(`\n[${rid}] HTTP ${res.status}`);
    console.log('x-api-status-code:', res.headers.get('x-api-status-code'), '| message:', res.headers.get('x-api-message'));
    console.log(text.slice(0, 600));
  } catch (e) {
    console.log(`\n[${rid}] 请求异常: ${e.message.slice(0, 150)}`);
  }
}
