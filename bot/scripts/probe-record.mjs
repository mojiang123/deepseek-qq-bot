import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

const db = new DatabaseSync('D:/QQBot/snowluma/app/data/10001/messages.db', { readOnly: true });
const rows = db.prepare("SELECT timestamp, is_group, session_id, data FROM messages WHERE data LIKE '%record%' ORDER BY timestamp DESC LIMIT 5").all();
console.log('命中', rows.length, '条');
for (const r of rows) {
  console.log('\n时间', new Date(Number(r.timestamp) * 1000).toLocaleString('zh-CN'), '| 群', r.is_group, '| 会话', r.session_id);
  console.log(String(r.data).slice(0, 900));
}
db.close();

const dirs = ['D:/QQBot/snowluma/app/data/10001'];
for (const d of dirs) {
  if (!fs.existsSync(d)) continue;
  const walk = (p, depth) => {
    if (depth > 2) return;
    for (const f of fs.readdirSync(p, { withFileTypes: true })) {
      const full = `${p}/${f.name}`;
      if (f.isDirectory()) walk(full, depth + 1);
      else if (/\.(silk|amr|wav|mp3|ogg|slk)$/i.test(f.name)) console.log('语音文件:', full, fs.statSync(full).size + 'B');
    }
  };
  walk(d, 0);
}
