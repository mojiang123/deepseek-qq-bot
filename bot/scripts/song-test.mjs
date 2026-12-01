// 试探：火山「音频生成」seed-audio-1.0 能不能真的出唱段
const APP = '<YOUR_VOLC_APPID>';
const TOKEN = '<YOUR_VOLC_ACCESS_TOKEN>';

const body = {
  model: 'seed-audio-1.0',
  text_prompt:
    '用一位年轻女声温柔地演唱一段原创小调，歌词只有一句：“今晚的风有点凉，你别再熬了，早点睡。” 旋律舒缓简单，带一点木吉他伴奏，唱两遍。',
  audio_config: { format: 'mp3', sample_rate: 24000 },
};

const t0 = Date.now();
const res = await fetch('https://openspeech.bytedance.com/api/v3/tts/create', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Api-App-Id': APP,
    'X-Api-Access-Key': TOKEN,
    'X-Api-Request-Id': crypto.randomUUID(),
  },
  body: JSON.stringify(body),
  signal: AbortSignal.timeout(110000),
});
const text = await res.text();
console.log('status', res.status, 'ms', Date.now() - t0);
console.log(text.slice(0, 400));
try {
  const j = JSON.parse(text);
  const audio = j?.audio || j?.data?.audio;
  if (audio) {
    const { writeFileSync } = await import('node:fs');
    const buf = Buffer.from(audio, 'base64');
    writeFileSync('data/voice/_song_test.mp3', buf);
    console.log('saved', buf.length, 'bytes, duration', j.duration ?? j?.data?.duration);
  }
} catch (e) {
  console.log('parse fail', e.message);
}
