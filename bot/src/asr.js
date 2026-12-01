// 听懂语音条：QQ 语音（silk/amr）→ 16k wav → 火山「录音文件识别 2.0」→ 文字
// 资源：volc.seedasr.auc（模型 2.0 标准版，20h 试用包），提交 submit + 轮询 query
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decode } from 'silk-wasm';
import { findFfmpeg } from './hervoice.js';

const exec = promisify(execFile);
const SUBMIT = 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit';
const QUERY = 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/query';
const MAX_BYTES = 8 * 1024 * 1024;

let cfg = {};
export function setAsrCfg(c = {}) {
  cfg = { ...c };
  return cfg;
}

/** PCM(s16le) 套一个 wav 头，省掉再调 ffmpeg */
function pcmToWav(pcm, sampleRate, channels = 1, bits = 16) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE((sampleRate * channels * bits) / 8, 28);
  header.writeUInt16LE((channels * bits) / 8, 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** 拿原始音频：支持本地路径 / file:// / http(s) 链接 */
async function fetchAudio(source = {}) {
  const raw = String(source.file || source.url || '');
  const url = String(source.url || '');
  const target = url || raw;
  if (!target) return { ok: false, reason: '没有音频地址' };

  if (/^file:\/\//i.test(target)) {
    const p = target.replace(/^file:\/\//i, '').replace(/^\/([A-Za-z]:)/, '$1');
    return fs.existsSync(p) ? { ok: true, buf: fs.readFileSync(p) } : { ok: false, reason: '本地文件不存在' };
  }
  if (/^https?:\/\//i.test(target)) {
    const res = await fetch(target, { signal: AbortSignal.timeout(Number(cfg.timeoutMs) || 15000) });
    if (!res.ok) return { ok: false, reason: `下载失败 HTTP ${res.status}` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) return { ok: false, reason: '语音太长' };
    return { ok: true, buf };
  }
  return fs.existsSync(target) ? { ok: true, buf: fs.readFileSync(target) } : { ok: false, reason: '找不到语音文件' };
}

/** 任意音频 → 16kHz 单声道 wav Buffer */
async function toWav(buf) {
  const head = buf.slice(0, 12).toString('latin1');
  if (head.startsWith('#!SILK_V3') || head.startsWith('\u0002#!SILK_V3')) {
    const { data } = await decode(buf, 16000); // silk 直接解到 16k PCM
    return { wav: pcmToWav(Buffer.from(data), 16000), needFfmpeg: false };
  }
  if (head.startsWith('#!AMR')) {
    // amr-nb / amr-wb 交给 ffmpeg
  }
  const ff = await findFfmpeg();
  if (!ff) throw new Error('没有 ffmpeg，解不了这种格式');
  return { buf, ff, needFfmpeg: true };
}

async function submitAndWait(wavBuf) {
  const appId = String(cfg.appId || '');
  const token = String(cfg.accessToken || '');
  if (!appId || !token) return { ok: false, reason: '没配 ASR 的 AppID / AccessToken' };
  const reqId = crypto.randomUUID();
  const headers = {
    'X-Api-App-Key': appId,
    'X-Api-Access-Key': token,
    'X-Api-Resource-Id': String(cfg.resourceId || 'volc.seedasr.auc'),
    'X-Api-Request-Id': reqId,
    'Content-Type': 'application/json',
  };
  const sub = await fetch(SUBMIT, {
    method: 'POST',
    headers: { ...headers, 'X-Api-Sequence': '-1' },
    body: JSON.stringify({
      user: { uid: 'qqbot' },
      audio: { format: 'wav', data: wavBuf.toString('base64') },
      request: { model_name: 'bigmodel', enable_itn: true, enable_punc: true },
    }),
    signal: AbortSignal.timeout(Number(cfg.timeoutMs) || 15000),
  });
  const code = sub.headers.get('x-api-status-code');
  if (sub.status !== 200 || (code && code !== '20000000')) {
    return { ok: false, reason: `提交失败 ${sub.status} ${code || ''} ${sub.headers.get('x-api-message') || ''}`.trim() };
  }

  const tries = Number(cfg.pollTimes) || 8;
  for (let i = 0; i < tries; i += 1) {
    await new Promise((r) => setTimeout(r, 900));
    const q = await fetch(QUERY, { method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(Number(cfg.timeoutMs) || 15000) });
    const txt = await q.text();
    const qc = q.headers.get('x-api-status-code');
    if (q.status === 200 && (qc === '20000000' || qc === '20000003') && txt.includes('"text"')) {
      try {
        const j = JSON.parse(txt);
        return { ok: true, text: String(j?.result?.text || '').trim(), duration: j?.audio_info?.duration };
      } catch {
        return { ok: false, reason: '结果解析失败' };
      }
    }
    if (qc && !['20000001', '20000002'].includes(qc)) {
      return { ok: false, reason: `查询失败 ${qc} ${txt.slice(0, 80)}` };
    }
  }
  return { ok: false, reason: '识别超时' };
}

/**
 * 语音条 → 文字
 * @param {{file?:string,url?:string}} source record 段的 data
 * @returns {{ok:boolean, text?:string, ms:number, reason?:string}}
 */
export async function transcribe(source) {
  const started = Date.now();
  try {
    const got = await fetchAudio(source);
    if (!got.ok) return { ok: false, reason: got.reason, ms: Date.now() - started };

    const mid = await toWav(got.buf);
    let wavBuf = mid.wav;
    if (mid.needFfmpeg) {
      const dir = fs.mkdtempSync('data/voice/asr-');
      const from = `${dir}/in.bin`;
      const to = `${dir}/out.wav`;
      fs.writeFileSync(from, mid.buf);
      await exec(mid.ff, ['-y', '-loglevel', 'error', '-i', from, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', to], { timeout: 15000 });
      wavBuf = fs.readFileSync(to);
      fs.rmSync(dir, { recursive: true, force: true });
    }

    const out = await submitAndWait(wavBuf);
    return { ...out, ms: Date.now() - started };
  } catch (err) {
    return { ok: false, reason: String(err.message || err).slice(0, 120), ms: Date.now() - started };
  }
}
