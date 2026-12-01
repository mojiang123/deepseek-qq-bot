import fs from 'node:fs';
import crypto from 'node:crypto';

const APPID = '<YOUR_VOLC_APPID>';
const TOKEN = '<YOUR_VOLC_ACCESS_TOKEN>';
const TEXT = '你好，我是心。今天天气不错，记得吃饭。';
const VOICE = 'zh_female_vv_uranus_bigtts';

function save(name, buf) {
  const p = `D:/QQBot/bot/data/voice/${name}`;
  fs.writeFileSync(p, buf);
  console.log('  saved', p, buf.length, 'bytes');
}

async function v1() {
  console.log('\n[v1 /api/v1/tts] cluster=volcano_tts voice=' + VOICE);
  const body = {
    app: { appid: APPID, token: TOKEN, cluster: 'volcano_tts' },
    user: { uid: 'xin' },
    audio: { voice_type: VOICE, encoding: 'mp3', speed_ratio: 1.0, rate: 24000, loudness_ratio: 1.0 },
    request: { reqid: crypto.randomUUID(), text: TEXT, operation: 'query', with_frontend: 1 },
  };
  const r = await fetch('https://openspeech.bytedance.com/api/v1/tts', {
    method: 'POST',
    headers: { Authorization: 'Bearer; ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const t = await r.text();
  console.log('  status', r.status, 'body', t.slice(0, 200));
  try {
    const j = JSON.parse(t);
    if (j.data) save('volc_v1_test.mp3', Buffer.from(j.data, 'base64'));
  } catch {}
}

async function v3() {
  console.log('\n[v3 /api/v3/tts/unidirectional]');
  const r = await fetch('https://openspeech.bytedance.com/api/v3/tts/unidirectional', {
    method: 'POST',
    headers: {
      'X-Api-App-Id': APPID,
      'X-Api-Access-Key': TOKEN,
      'X-Api-Resource-Id': 'seed-tts-2.0',
      'X-Api-Request-Id': crypto.randomUUID(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      user: { uid: 'xin' },
      req_params: { text: TEXT, speaker: VOICE, audio_params: { format: 'mp3', sample_rate: 24000 } },
    }),
  });
  const t = await r.text();
  console.log('  status', r.status, 'body', t.slice(0, 300));
  const chunks = [];
  for (const line of t.split('\n')) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line);
      if (j.data) chunks.push(Buffer.from(j.data, 'base64'));
    } catch {}
  }
  if (chunks.length) save('volc_v3_test.mp3', Buffer.concat(chunks));
}

async function v3plan() {
  console.log('\n[v3 plan 端点 + X-Api-Key]');
  const r = await fetch('https://openspeech.bytedance.com/api/v3/plan/tts/unidirectional', {
    method: 'POST',
    headers: {
      'X-Api-Key': TOKEN,
      'X-Api-Resource-Id': 'seed-tts-2.0',
      'X-Control-Require-Usage-Tokens-Return': '*',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      req_params: { text: TEXT, speaker: VOICE, audio_params: { format: 'mp3', sample_rate: 24000 } },
    }),
  });
  const t = await r.text();
  console.log('  status', r.status, 'body', t.slice(0, 250));
}

const run = async () => {
  try { await v1(); } catch (e) { console.log('  v1 err', e.message); }
  try { await v3(); } catch (e) { console.log('  v3 err', e.message); }
  try { await v3plan(); } catch (e) { console.log('  v3plan err', e.message); }
};
run();
