/**
 * 她自己画表情。
 * 出图这条链路做了三种后端，按 config.bot.image.provider 选：
 *   pollinations —— 免 key，能用但排队/限流（经常 402），当兜底
 *   siliconflow  —— 硅基流动，填 key 就能用（Kwai-Kolors / FLUX）
 *   ark          —— 火山方舟 Seedream（豆包同款，质量最好）
 * 画完统一裁掉底部水印、缩到 420、存进 data/sticker，文件名就是她以后叫的名字。
 */

import { mkdirSync, writeFileSync, unlinkSync, statSync, existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BOT_ROOT = resolve(HERE, '..');
const STICKER_DIR = join(BOT_ROOT, 'data', 'sticker');
const RAW_DIR = join(BOT_ROOT, 'data', 'sticker', '_raw');
const PS1 = join(BOT_ROOT, 'scripts', 'make-sticker.ps1');

/** 固定的角色底子：白发、猫耳、蓝眼、黑裙，保证每张都是同一个人 */
const CHARACTER =
  'chibi anime catgirl sticker, super deformed, huge head small body, white bob hair with cat ears, big blue eyes, black dress, thick clean outline, flat plain white background, sticker art, cute';

const NEGATIVE = 'no text, no letters, no watermark, no signature, no border';

const PS_EXE = existsSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  ? 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  : 'powershell.exe';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

/** 免 key 通道被限流后，半小时内不再去撞它 */
let blockedUntil = 0;

function safeName(name) {
  const s = String(name || '')
    .replace(/[\\/:*?"<>|\s]/g, '')
    .slice(0, 8);
  return s || '表情';
}

function pickSeed() {
  return Math.floor(Math.random() * 2_000_000);
}

async function fetchTo(url, out, timeoutMs = 120_000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`画图的服务器回了 ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 20_000) throw new Error('图太小了，像张空白');
    writeFileSync(out, buf);
    return buf.length;
  } finally {
    clearTimeout(timer);
  }
}

async function postJson(url, body, key, timeoutMs = 120_000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: ac.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'User-Agent': UA },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`接口回了 ${res.status}：${text.slice(0, 120)}`);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('接口回的不是 JSON');
    }
  } finally {
    clearTimeout(timer);
  }
}

/** 图生出来之后：裁水印 + 缩到 420 */
function shrink(rawPath, outPath, { size = 420, cutBottom = 0.12 } = {}) {
  return new Promise((ok, fail) => {
    execFile(
      PS_EXE,
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1, '-In', rawPath, '-Out', outPath, '-Size', String(size), '-CutBottom', String(cutBottom)],
      { timeout: 45_000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) return fail(new Error((stderr || err.message || '').slice(0, 200)));
        ok(String(stdout || '').trim());
      },
    );
  });
}

const BACKENDS = {
  async pollinations({ prompt, raw, seed }) {
    if (Date.now() < blockedUntil) throw new Error('免费通道还在限流，先歇一会儿');
    const url =
      `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}` +
      `?width=512&height=512&nologo=true&seed=${seed}`;
    try {
      await fetchTo(url, raw);
    } catch (err) {
      if (/40[23]|429/.test(String(err.message))) blockedUntil = Date.now() + 30 * 60 * 1000;
      throw err;
    }
  },

  async siliconflow({ prompt, raw, cfg, seed }) {
    if (!cfg.key) throw new Error('硅基流动没填 key');
    const model = cfg.model || 'Kwai-Kolors/Kolors';
    const data = await postJson(
      'https://api.siliconflow.cn/v1/images/generations',
      {
        model,
        prompt,
        negative_prompt: NEGATIVE,
        image_size: '1024x1024',
        batch_size: 1,
        num_inference_steps: 25,
        guidance_scale: 7.5,
        seed,
      },
      cfg.key,
    );
    const u = data?.images?.[0]?.url || data?.data?.[0]?.url;
    if (!u) throw new Error('硅基流动没给图片地址');
    await fetchTo(u, raw);
  },

  async ark({ prompt, raw, cfg, seed }) {
    if (!cfg.key) throw new Error('方舟没填 key');
    const model = cfg.model || 'doubao-seedream-5-5-261028';
    const data = await postJson(
      'https://ark.cn-beijing.volces.com/api/v3/images/generations',
      {
        model,
        prompt,
        size: '1K',
        response_format: 'url',
        output_format: 'png',
        watermark: false,
        seed,
      },
      cfg.key,
    );
    const u = data?.data?.[0]?.url;
    if (!u) throw new Error('方舟没给图片地址');
    await fetchTo(u, raw);
  },
};

/**
 * @param {{name?: string, look?: string, seed?: number, cfg?: {provider?: string, key?: string, model?: string}}} opts
 * @returns {Promise<{file: string, name: string, bytes: number, by: string}>}
 */
export async function drawSticker({ name, look, seed, cfg = {} } = {}) {
  const nick = safeName(name);
  const mood = String(look || '').trim() || '开心地笑';
  mkdirSync(RAW_DIR, { recursive: true });

  const prompt = `${CHARACTER}, expression: ${mood}, ${NEGATIVE}`;
  const raw = join(RAW_DIR, `${nick}.png`);
  const out = join(STICKER_DIR, `${nick}.png`);

  // 主后端失败就退到免 key 的，别让"画不了"直接砸到她头上
  const chain = [String(cfg.provider || 'pollinations'), 'pollinations'].filter(
    (p, i, arr) => BACKENDS[p] && arr.indexOf(p) === i,
  );

  let lastErr = null;
  for (const p of chain) {
    if (p !== 'pollinations' && !cfg.key) continue;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await BACKENDS[p]({ prompt, raw, cfg, seed: seed ?? pickSeed() });
        // 免费通道右下角有 logo，要切；方舟已经关了水印，切了反而把脚裁掉
        await shrink(raw, out, { cutBottom: p === 'pollinations' ? 0.12 : 0 });
        try {
          unlinkSync(raw);
        } catch { /* 留着也无所谓 */ }
        return { file: out, name: nick, bytes: statSync(out).size, by: p };
      } catch (err) {
        lastErr = err;
        if (/40[23]|429/.test(String(err.message))) await new Promise((r) => setTimeout(r, 15_000));
      }
    }
  }
  throw lastErr || new Error('没画成');
}

export { STICKER_DIR, safeName };
