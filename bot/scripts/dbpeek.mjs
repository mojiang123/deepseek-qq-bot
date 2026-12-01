import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('D:/QQBot/snowluma/app/data/10001/messages.db', { readOnly: true });
const cols = db.prepare('pragma table_info(messages)').all();
console.log('列：', cols.map((c) => c.name).join(', '));
const n = Number(process.argv[2] || 3);
const rows = db.prepare(`select * from messages order by rowid desc limit ${n}`).all();
for (const r of rows) {
  const data = String(r.data || '');
  let brief = '';
  try {
    const arr = JSON.parse(data);
    const segs = Array.isArray(arr) ? arr : arr.message || arr;
    brief = JSON.stringify(Array.isArray(segs) ? segs.map((s) => ({ t: s.type, d: s.data })) : segs).slice(0, 400);
  } catch { brief = data.slice(0, 200); }
  console.log('---', JSON.stringify({ ...r, data: undefined }).slice(0, 160));
  console.log(brief);
}
