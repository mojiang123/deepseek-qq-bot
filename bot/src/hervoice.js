// 她说话：文字 → 声音文件（wav → amr/mp3），配合 onebot 的 record 段发出去
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const PS1 = path.join(here, 'tts.ps1');
const PS = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';

let ffmpegPath = null;
function wingetFfmpeg() {
  const base = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const d of fs.readdirSync(base)) {
      if (!/ffmpeg/i.test(d)) continue;
      const bin = path.join(base, d, fs.readdirSync(path.join(base, d)).find((x) => /full_build|essentials/i.test(x)) || '', 'bin', 'ffmpeg.exe');
      if (fs.existsSync(bin)) return bin;
    }
  } catch { /* 没有就拉倒 */ }
  return null;
}
export async function findFfmpeg() {
  if (ffmpegPath) return ffmpegPath;
  const guesses = [
    'ffmpeg',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
    wingetFfmpeg(),
  ].filter(Boolean);
  for (const g of guesses) {
    try {
      await exec(g, ['-version'], { timeout: 8000, windowsHide: true });
      ffmpegPath = g;
      return g;
    } catch { /* 继续找 */ }
  }
  return null;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// 去掉不适合朗读的东西：markdown、表情标记、链接
export function speakable(text) {
  return String(text || '')
    .replace(/\[\[[^\]]{0,40}\]{1,2}\]/g, '')
    .replace(/`+[^`]*`+/g, '')
    .replace(/[*_#>]+/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const VOLC_URL = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional';

// 火山豆包语音合成：一次请求，逐行 JSON 回 base64 音频（新版 v3，AppID + Access Token 鉴权）
async function volcSynthesize(text, cfg = {}) {
  const started = Date.now();
  const appId = String(cfg.appId || '').trim();
  const token = String(cfg.accessToken || '').trim();
  const apiKey = String(cfg.apiKey || '').trim();
  if (!token && !apiKey) return { ok: false, reason: '还没填火山的语音凭证' };
  const dir = path.resolve(cfg.dir || 'data/voice');
  fs.mkdirSync(dir, { recursive: true });
  const id = `${stamp()}-${crypto.randomBytes(3).toString('hex')}`;
  const mp3 = path.join(dir, `${id}.mp3`);

  const body = {
    req_params: {
      text,
      speaker: String(cfg.speaker || 'zh_female_vv_uranus_bigtts'),
      audio_params: { format: 'mp3', sample_rate: 24000 },
    },
  };

  let res;
  try {
    res = await fetch(VOLC_URL, {
      method: 'POST',
      headers: {
        'X-Api-App-Id': appId,
        'X-Api-Access-Key': token,
        'X-Api-Resource-Id': String(cfg.resourceId || 'seed-tts-2.0'),
        'X-Api-Request-Id': crypto.randomUUID(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Number(cfg.timeoutMs || 20000)),
    });
  } catch (err) {
    return { ok: false, reason: `连不上火山：${String(err.message || err).slice(0, 90)}` };
  }

  const chunks = [];
  let fail = '';
  try {
    // v3 一次返回整段（可能多行 JSON），先整段读再逐行解析，避免按网络 chunk 切分时把 JSON 切坏
    const bodyText = await res.text();
    for (const raw of bodyText.split('\n')) {
      const t = raw.trim();
      if (!t) continue;
      let j;
      try { j = JSON.parse(t); } catch { continue; }
      if (j.code === 20000000) break;
      if (j.code && j.code !== 0) {
        fail = `code ${j.code}：${String(j.message || '').slice(0, 80)}`;
        break;
      }
      if (j.data) chunks.push(Buffer.from(j.data, 'base64'));
    }
  } catch (err) {
    fail = String(err.message || err).slice(0, 90);
  }
  if (fail) return { ok: false, reason: `火山回话不对，${fail}` };
  if (!chunks.length) return { ok: false, reason: `火山没给音频（HTTP ${res.status}）` };
  fs.writeFileSync(mp3, Buffer.concat(chunks));

  let audio = mp3;
  const ff = await findFfmpeg();
  if (ff) {
    const amr = path.join(dir, `${id}.amr`);
    try {
      await exec(ff, ['-y', '-loglevel', 'error', '-i', mp3, '-ar', '16000', '-ac', '1', '-c:a', 'libvo_amrwbenc', '-b:a', '23.85k', amr], { timeout: 20000, windowsHide: true });
      if (fs.existsSync(amr) && fs.statSync(amr).size > 0) {
        audio = amr;
      }
    } catch { /* 转不了就发 mp3 */ }
  }
  return { ok: true, path: audio, bytes: fs.statSync(audio).size, ms: Date.now() - started, text };
}

export async function synthesize(text, cfg = {}) {
  const started = Date.now();
  const dir = path.resolve(cfg.dir || 'data/voice');
  fs.mkdirSync(dir, { recursive: true });
  const clean = speakable(text);
  if (!clean) return { ok: false, reason: '没有可念的字' };
  const maxChars = Number(cfg.maxChars || 120);
  const script = clean.length > maxChars ? clean.slice(0, maxChars) : clean;

  const volcReady = String(cfg.provider || '') === 'volc'
    && String(cfg.accessToken || '').trim()
    && String(cfg.appId || '').trim();
  if (volcReady) {
    const r = await volcSynthesize(script, cfg);
    if (r.ok || !cfg.fallback) return { ...r, truncated: clean.length > script.length };
    // 火山挂了还能用本机嗓子顶着
  }

  const id = `${stamp()}-${crypto.randomBytes(3).toString('hex')}`;
  const txt = path.join(dir, `_${id}.txt`);
  const wav = path.join(dir, `${id}.wav`);
  fs.writeFileSync(txt, script, 'utf8');

  try {
    await exec(PS, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', PS1,
      '-TextFile', txt,
      '-OutWav', wav,
      '-VoiceMatch', String(cfg.voiceMatch || 'Huihui'),
      '-Rate', String(cfg.rate ?? 0),
    ], { timeout: Number(cfg.timeoutMs || 20000), windowsHide: true });
  } catch (err) {
    fs.rmSync(txt, { force: true });
    return { ok: false, reason: `合成失败：${String(err.message || err).slice(0, 120)}` };
  } finally {
    fs.rmSync(txt, { force: true });
  }

  if (!fs.existsSync(wav)) return { ok: false, reason: '合成没出文件' };
  let audio = wav;

  // QQ 语音条要 amr，wav 直接发只会被当成文件
  const ff = await findFfmpeg();
  if (ff) {
    const amr = path.join(dir, `${id}.amr`);
    try {
      await exec(ff, ['-y', '-loglevel', 'error', '-i', wav, '-ar', '16000', '-ac', '1', '-c:a', 'libvo_amrwbenc', '-b:a', '23.85k', amr], { timeout: 20000, windowsHide: true });
      if (fs.existsSync(amr) && fs.statSync(amr).size > 0) {
        fs.rmSync(wav, { force: true });
        audio = amr;
      }
    } catch { /* amr 编不了就留着 wav */ }
  }

  const bytes = fs.statSync(audio).size;
  return { ok: true, path: audio, bytes, ms: Date.now() - started, text: script, truncated: clean.length > script.length };
}

const SING_URL = 'https://openspeech.bytedance.com/api/v3/tts/create';

/** 唱歌：走火山「音频生成」seed-audio-1.0，出的是带旋律的唱段，不是念歌词 */
export async function sing(prompt, cfg = {}) {
  const started = Date.now();
  const appId = String(cfg.appId || '').trim();
  const token = String(cfg.accessToken || '').trim();
  if (!appId || !token) return { ok: false, reason: '还没填火山的语音凭证' };
  const words = String(prompt || '').trim();
  if (!words) return { ok: false, reason: '没说要唱什么' };
  const text = words.length > 3000 ? words.slice(0, 3000) : words;
  const dir = path.resolve(cfg.dir || 'data/voice');
  fs.mkdirSync(dir, { recursive: true });
  const id = `${stamp()}-${crypto.randomBytes(3).toString('hex')}`;
  const mp3 = path.join(dir, `${id}.mp3`);

  let res;
  try {
    res = await fetch(SING_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-App-Id': appId,
        'X-Api-Access-Key': token,
        'X-Api-Request-Id': crypto.randomUUID(),
      },
      body: JSON.stringify({
        model: String(cfg.singModel || 'seed-audio-1.0'),
        text_prompt: text,
        audio_config: { format: 'mp3', sample_rate: 24000 },
      }),
      signal: AbortSignal.timeout(Number(cfg.singTimeoutMs || 110000)),
    });
  } catch (err) {
    return { ok: false, reason: `连不上火山：${String(err.message || err).slice(0, 90)}` };
  }

  const raw = await res.text();
  if (!res.ok) {
    let msg = raw.slice(0, 120);
    try {
      const j = JSON.parse(raw);
      msg = `${j.code ?? ''} ${j.message ?? ''}`.trim() || msg;
    } catch { /* 不是 JSON 就用原文 */ }
    return { ok: false, reason: `火山不认（HTTP ${res.status}）：${msg}` };
  }
  let j;
  try { j = JSON.parse(raw); } catch { return { ok: false, reason: '火山回的不是 JSON' }; }
  const b64 = j?.audio || j?.data?.audio;
  if (!b64) return { ok: false, reason: `火山没给音频（${String(j?.message || '').slice(0, 60) || '空的'}）` };
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) return { ok: false, reason: '火山给的音频是空的' };
  fs.writeFileSync(mp3, buf);

  let audio = mp3;
  const ff = await findFfmpeg();
  if (ff) {
    const amr = path.join(dir, `${id}.amr`);
    try {
      await exec(ff, ['-y', '-loglevel', 'error', '-i', mp3, '-ac', '1', '-ar', '16000', '-c:a', 'libvo_amrwbenc', '-b:a', '23.85k', amr], { timeout: 40000, windowsHide: true });
      if (fs.existsSync(amr) && fs.statSync(amr).size > 0) audio = amr;
    } catch { /* 转不了就发 mp3 */ }
  }
  const duration = Number(j?.duration || j?.data?.duration || 0);
  return { ok: true, path: audio, bytes: fs.statSync(audio).size, ms: Date.now() - started, duration };
}

export function cleanupVoice(cfg = {}) {
  const dir = path.resolve(cfg.dir || 'data/voice');
  const keep = Number(cfg.keepFiles || 40);
  try {
    const files = fs.readdirSync(dir)
      .filter((f) => /\.(amr|wav|mp3)$/i.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const item of files.slice(keep)) fs.rmSync(path.join(dir, item.f), { force: true });
  } catch { /* 目录还没有就算了 */ }
}
