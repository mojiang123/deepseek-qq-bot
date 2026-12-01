import tls from 'node:tls';
import crypto from 'node:crypto';
import fs from 'node:fs';

const TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const WIN_EPOCH = 11644473600;
const CHROMIUM = '143.0.3650.75';
const M = (1n << 32n) - 1n;
const BIG = BigInt;

const COEF = [
  [0xe82e91b1, 0xb32700d0], [0x44de24c6, 0x88dff51d], [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf], [0x8d1ec211, 0xd405b4d5], [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6], [0xf0a5b9d5, 0x82b2c1fb], [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464], [0xbed20560, 0x3c3c74f3], [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1], [0xcb49e3c6, 0xc5626167],
];
const FACTOR = BIG(0x82893933);
const ADJ0 = BIG(0xf2f90b1a);
const ADJ1 = BIG(0x0b1a0000);

const rol16 = (v) => { v &= M; return ((v << 16n) | (v >> 16n)) & M; };

function wordsLe4Even(buf) {
  const size = Math.ceil((buf.length + 1) / 8) * 8;
  const padded = Buffer.alloc(size);
  buf.copy(padded, 1);
  const out = [];
  for (let i = 0; i + 4 <= size; i += 4) out.push(BIG(padded.readUInt32LE(i)));
  return out;
}

const PREFIX = Buffer.from('Copyright (C) Microsoft Corporation. All rights reserved.');
function cs64With(data, digest) {
  let keyA = BIG(digest.readUInt32LE(0)) | 1n;
  let keyB = BIG(digest.readUInt32LE(4)) | 1n;
  const factors = [(keyA * FACTOR) & M, (keyB * FACTOR) & M];
  const terms = [];
  const offsets = [];
  COEF.forEach(([c, o], i) => {
    terms.push((BIG(c) * factors[i % 2]) & M);
    offsets.push(BIG(o));
  });
  const words = wordsLe4Even(data);
  words.forEach((word, i) => {
    let term = word * (i % 2 === 0 ? keyA : keyB);
    let offset = rol16(word) * (i % 2 === 0 ? BIG(0xef0569fb) : BIG(0xc31713db));
    if (i === 0) { term += ADJ0 * factors[0]; offset += ADJ1; }
    terms.push(term & M);
    offsets.push(offset & M);
  });
  let swapAcc = 0n; let swapLast = 0n; let state = 0n; let acc = 0n;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i]; const y = terms[i + 1];
    let t = rol16((offsets[i] + x) & M);
    let q = (t * BIG(0x76f50f34)) & M;
    swapAcc += (rol16(q) * BIG(0xc3efea97) + q);
    t = rol16((offsets[i + 1] + y) & M);
    q = (t * BIG(0x1881ce3c)) & M;
    swapLast = (rol16(q) * BIG(0x35bd1ec9) + q) & M;
    swapAcc = swapAcc + swapLast;
    state = (state * keyA + x) & M;
    state = (rol16(state) * BIG(0xcf98b111)) & M;
    state = (rol16(state) * BIG(0x87085b9f)) & M;
    state = (rol16(state) * BIG(0x12ceb96d)) & M;
    state = (rol16(state) * BIG(0x257e1d83)) & M;
    acc += state;
    t = (state * keyB + y) & M;
    t = (rol16(t) * BIG(0xa27416f5)) & M;
    t = (rol16(t) * BIG(0xd38396ff)) & M;
    state = rol16((rol16(t) * BIG(0x7c932b89)) & M) * BIG(0xbfa49f69) & M;
    acc = acc + state;
  }
  const h1 = (swapLast ^ state) & 0xffffffffn;
  const h2 = (swapAcc ^ acc) & 0xffffffffn;
  return h1.toString(16).padStart(8, '0').toUpperCase() + h2.toString(16).padStart(8, '0').toUpperCase();
}

function secMsGec(nowSec = Date.now() / 1000) {
  const epoch = BigInt(Math.floor(nowSec)) + BIG(WIN_EPOCH);
  const rounded = epoch - (epoch % 300n);
  const ticks = rounded * 10000000n;
  const data = Buffer.from(`${ticks}${TOKEN}`, 'ascii');
  const digest = crypto.createHash('sha256').update(Buffer.concat([PREFIX, data])).digest();
  const sha = digest.toString('hex').toUpperCase();
  return `${cs64With(data, digest)}-${sha}`;
}

if (process.env.TTS_TOKEN_ONLY) { console.log(secMsGec()); process.exit(0); }
// app 层：SSML + 参数
const VOICE = process.argv[2] || 'zh-CN-XiaoyiNeural';
const TEXT = process.argv[3] || '嗯，我在。';
const OUT = process.argv[4] || 'D:\\QQBot\\bot\\data\\.tts_test.mp3';

const rid = crypto.randomUUID().replace(/-/g, '');
const gec = secMsGec();
const path = `/tts/cognitiveservices/websocket/v1?Ocp-Apim-Subscription-Key=${TOKEN}`
  + `&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=2-${CHROMIUM}`;

const key = Buffer.from(crypto.randomBytes(16)).toString('base64');
const headers = [
  `GET ${path} HTTP/1.1`,
  'Host: speech.platform.bing.com',
  'Connection: Upgrade',
  'Upgrade: websocket',
  `Sec-WebSocket-Key: ${key}`,
  'Sec-WebSocket-Version: 13',
  'Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits',
  'Accept: */*',
  'Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
  `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`,
  'Accept-Language: en-US,en;q=0.9',
  'Pragma: no-cache',
  'Cache-Control: no-cache',
  `Cookie: muid=${crypto.randomBytes(16).toString('hex').toUpperCase()};`,
  '',
  '',
].join('\r\n');

function frame(opcode, payload) {
  const buf = Buffer.from(payload);
  const len = buf.length;
  let head;
  if (len < 126) {
    head = Buffer.from([0x80 | opcode, 0x80 | len]);
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode; head[1] = 0x80 | 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode; head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) masked[i] = buf[i] ^ mask[i % 4];
  return Buffer.concat([head, mask, masked]);
}

const sock = tls.connect({ host: 'speech.platform.bing.com', port: 443, servername: 'speech.platform.bing.com' }, () => {
  sock.write(headers);
});

let upgraded = false;
let pending = Buffer.alloc(0);
const audio = [];
let frag = [];
let done = false;

function parseFrames() {
  while (pending.length >= 2) {
    const b0 = pending[0]; const b1 = pending[1];
    let len = b1 & 0x7f;
    let off = 2;
    if (len === 126) { if (pending.length < 4) return; len = pending.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (pending.length < 10) return; len = Number(pending.readBigUInt64BE(2)); off = 10; }
    if (pending.length < off + len) return;
    const opcode = b0 & 0x0f;
    const fin = (b0 & 0x80) !== 0;
    const data = pending.subarray(off, off + len);
    pending = pending.subarray(off + len);
    if (opcode === 0x9) { sock.write(frame(0xa, data)); continue; }
    if (opcode === 0x8) { finish(); return; }
    if (opcode === 0x0) { frag.push(Buffer.from(data)); }
    else { frag = [Buffer.from(data)]; }
    if (fin) {
      const whole = Buffer.concat(frag);
      frag = [];
      handleMessage(whole);
      if (done) return;
    }
  }
}

function handleMessage(buf) {
  const txt = buf.toString('utf8');
  if (txt.includes('Path:turn.end')) { finish(); return; }
  if (txt.includes('Path:audio.metadata') || txt.includes('Path:turn.start') || txt.includes('Path:response')) return;
  const idx = txt.indexOf('Path:audio\r\n');
  if (idx >= 0) {
    const sep = txt.indexOf('\r\n\r\n', idx);
    if (sep >= 0) audio.push(buf.subarray(sep + 4));
  }
}

function finish() {
  if (done) return;
  done = true;
  const out = Buffer.concat(audio);
  if (!out.length) { console.log('没拿到音频'); process.exit(3); }
  fs.writeFileSync(OUT, out);
  console.log('OK', OUT, out.length, 'bytes | gec', gec.slice(0, 20) + '…');
  sock.destroy();
  process.exit(0);
}

sock.on('data', (d) => {
  if (!upgraded) {
    pending = Buffer.concat([pending, d]);
    const end = pending.indexOf('\r\n\r\n');
    if (end < 0) return;
    const head = pending.subarray(0, end).toString();
    pending = pending.subarray(end + 4);
    if (!head.startsWith('HTTP/1.1 101')) {
      console.log('握手失败:\n' + head.split('\r\n').slice(0, 3).join('\n'));
      process.exit(1);
    }
    upgraded = true;
    const cfg = `X-Timestamp:${new Date().toUTCString()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n`
      + '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}';
    sock.write(frame(0x1, cfg));
    const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>`
      + `<voice name='${VOICE}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${TEXT}</prosody></voice></speak>`;
    const req = `X-RequestId:${rid}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${new Date().toUTCString()}Z\r\nPath:ssml\r\n\r\n${ssml}`;
    sock.write(frame(0x1, req));
    return;
  }
  pending = Buffer.concat([pending, d]);
  parseFrames();
});

sock.on('error', (e) => { console.log('TLS 错误', e.code || '', e.message); process.exit(2); });
setTimeout(() => { if (!done) { console.log('超时'); process.exit(5); } }, 20000);
