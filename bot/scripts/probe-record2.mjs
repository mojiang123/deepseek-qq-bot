import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const db = new DatabaseSync('D:/QQBot/snowluma/app/data/10001/messages.db', { readOnly: true });
const rows = db.prepare("SELECT timestamp, is_group, session_id, data FROM messages WHERE data LIKE '%\"record\"%' AND data LIKE '%message_type%' AND data NOT LIKE '%message_sent%' ORDER BY timestamp DESC LIMIT 6").all();
console.log('别人发的语音条：', rows.length, '条');
let target = null;
for (const r of rows) {
  const d = JSON.parse(String(r.data));
  const seg = (d.message || []).find((s) => s.type === 'record');
  console.log('\n', new Date(Number(r.timestamp) * 1000).toLocaleString('zh-CN'), '群', r.is_group, '会话', r.session_id, '| 发送者', d.user_id);
  console.log('  file=', seg?.data?.file, '\n  url=', String(seg?.data?.url || '').slice(0, 120));
  if (!target && seg?.data?.url) target = seg.data.url;
}
db.close();

if (target) {
  const buf = Buffer.from(await (await fetch(target)).arrayBuffer());
  const p = 'D:/QQBot/bot/data/voice/_probe.bin';
  fs.writeFileSync(p, buf);
  console.log('\n下载', buf.length, 'B，头 16 字节：', buf.slice(0, 16).toString('hex'));
  const head = buf.slice(0, 12).toString('latin1');
  console.log('头部文本:', JSON.stringify(head));
  try {
    const out = execFileSync('C:\\Users\\admin\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.1-full_build\\bin\\ffprobe.exe', ['-hide_banner', '-i', p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    console.log(out.slice(-400));
  } catch (e) {
    console.log('ffprobe 说：', String(e.stderr || e.message).slice(-500));
  }
} else {
  console.log('没有可下载的样本');
}
