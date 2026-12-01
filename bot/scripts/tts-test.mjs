const TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const VOICE = process.argv[2] || 'zh-CN-XiaoyiNeural';
const TEXT = process.argv[3] || '嗯，我在。你说。';
const OUT = process.argv[4] || './.tts_test.mp3';

const rid = crypto.randomUUID().replace(/-/g, '');
const url = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TOKEN}&ConnectionId=${rid}`;

const fmt = new Date().toISOString().replace('T', ' ').replace(/\..*/, '');
const cfg = `X-Timestamp:${fmt}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`;
const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'><voice name='${VOICE}'><prosody rate='+0%' pitch='+0Hz'>${TEXT}</prosody></voice></speak>`;
const req = `X-RequestId:${rid}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${fmt}Z\r\nPath:ssml\r\n\r\n${ssml}`;

const chunks = [];
let done = false;
const ws = new WebSocket(url);
ws.binaryType = 'arraybuffer';

const timer = setTimeout(() => { if (!done) { console.log('超时'); process.exit(2); } }, 15000);

ws.addEventListener('open', () => {
  ws.send(cfg);
  setTimeout(() => ws.send(req), 50);
});

ws.addEventListener('message', async (e) => {
  if (typeof e.data === 'string') {
    if (e.data.includes('Path:turn.end')) {
      done = true;
      clearTimeout(timer);
      const buf = Buffer.concat(chunks);
      if (!buf.length) { console.log('没拿到音频'); process.exit(3); }
      const fs = await import('node:fs/promises');
      await fs.writeFile(OUT, buf);
      console.log('OK', OUT, buf.length, 'bytes', VOICE, '首帧', buf.slice(0, 3).toString('hex'));
      ws.close();
      process.exit(0);
    }
    return;
  }
  const buf = Buffer.from(e.data);
  // 二进制帧头以 "Path:audio\r\n" 结尾，音频紧随其后
  const idx = buf.indexOf('Path:audio');
  if (idx < 0) return;
  const hdrEnd = buf.indexOf('\r\n\r\n', idx);
  if (hdrEnd < 0) return;
  chunks.push(buf.slice(hdrEnd + 4));
});

ws.addEventListener('error', (e) => { console.log('WS 错误', e.message || e); process.exit(4); });
