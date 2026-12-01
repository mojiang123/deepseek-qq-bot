// 把记忆按「群」「人」「私聊」拆成可读档案。纯函数 + 文件写出，不依赖运行中的 bot。
// 取向：轻。档案里只放「她真记得的事」，人名名单单独丢一个 txt，不进 md，免得一读就吃掉几万 token。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const day = (iso) => String(iso || '').slice(0, 10) || '?';
const safe = (s) =>
  String(s || '')
    .replace(/[\u200b-\u200f\u2028-\u202e\u2060\ufeff]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .slice(0, 40) || '未署名';

// 一条记忆压到一行，别让单条长段落把档案撑爆
const clip = (s, n = 90) => {
  const t = String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const oneLine = (list, n = 2) =>
  list
    .slice(-n)
    .map((x) => clip(x?.txt ?? x, 46))
    .join(' / ');

/**
 * 结构：
 *   整理/
 *     索引.md              一行一条，谁在哪、记得什么，grep QQ 号直达
 *     总览.md              统计 + 规则，很短
 *     人/群/<群号>.md      只写有记忆的人；名单另存
 *     人/私聊/<QQ>_<名>.md 一对一；顶部一句摘要，细节在后
 *     群/<群号>.md         群层面的事（没有具体人的）、应下的
 *     名单/<群号>.txt      qq<TAB>名字，一行一个，不进上下文
 */
export function writeDossier({ root, state, logger }) {
  const scopes = state?.scopes || {};
  const outRoot = join(root, '整理');

  // 整个重建，避免换结构后旧文件残留
  for (const sub of ['人', '群', '名单']) rmSync(join(outRoot, sub), { recursive: true, force: true });
  mkdirSync(join(outRoot, '人', '群'), { recursive: true });
  mkdirSync(join(outRoot, '人', '私聊'), { recursive: true });
  mkdirSync(join(outRoot, '群'), { recursive: true });
  mkdirSync(join(outRoot, '名单'), { recursive: true });

  /** uid -> { uid, names:Set, warmth, rooms:Set, roomNotes:Map<scope, note[]>, privateNotes:[], promises:[] } */
  const people = new Map();
  const touch = (uid, name) => {
    const id = String(uid);
    if (!people.has(id)) {
      people.set(id, {
        uid: id,
        names: new Set(),
        warmth: 0,
        rooms: new Set(),
        roomNotes: new Map(),
        privateNotes: [],
        promises: [],
      });
    }
    const p = people.get(id);
    if (name) p.names.add(name);
    return p;
  };

  const groupScopes = Object.entries(scopes).filter(([k]) => k.startsWith('g:'));
  const privateScopes = Object.entries(scopes).filter(([k]) => k.startsWith('p:'));

  for (const [scope, sc] of groupScopes) {
    for (const [uid, m] of Object.entries(sc.members || {})) {
      const p = touch(uid, m.name);
      if (typeof m.warmth === 'number') p.warmth = Math.max(p.warmth, m.warmth);
      p.rooms.add(scope);
    }
    for (const n of sc.notes || []) {
      if (!n.u) continue; // 没有具体人的，进群档案
      const p = touch(n.u, '');
      p.rooms.add(scope);
      const arr = p.roomNotes.get(scope) || [];
      arr.push(n);
      p.roomNotes.set(scope, arr);
    }
  }

  for (const [scope, sc] of privateScopes) {
    const uid = scope.slice(2);
    const p = touch(uid, '');
    p.rooms.add(scope);
    p.privateNotes.push(...(sc.notes || []));
    p.promises.push(...(sc.promises || []));
  }

  // 名单：单独一个 txt，一行一个，不进 md
  const rosterRefs = new Map();
  for (const [scope, sc] of groupScopes) {
    const gid = scope.slice(2);
    const members = Object.entries(sc.members || {});
    const lines = members
      .map(([uid, m]) => `${uid}\t${m.name || ''}`)
      .sort((a, b) => a.localeCompare(b, 'zh'));
    writeFileSync(join(outRoot, '名单', `${safe(gid)}.txt`), `${lines.join('\n')}\n`, 'utf8');
    rosterRefs.set(scope, members.length);
  }

  const index = ['# 索引', '', '一行一条：谁、在哪、记得几条。要查某人 grep 他的 QQ 号或名字就行。', ''];
  const overview = ['# 记忆整理', '', `生成时间：${new Date().toLocaleString('zh-CN')}`, ''];
  let peopleCount = 0;

  // —— 每个群一份人档 ——
  for (const [scope, sc] of groupScopes) {
    const gid = scope.slice(2);
    const members = Object.entries(sc.members || {});
    const withNotes = [];
    for (const [uid, m] of members) {
      const p = people.get(String(uid));
      const mine = (p?.roomNotes.get(scope) || []).filter(Boolean);
      if (!mine.length) continue;
      const label = m.name || [...(p?.names || [])].filter(Boolean)[0] || (mine.find((n) => n.who)?.who ?? '未署名');
      withNotes.push({ uid: String(uid), name: label, warmth: m.warmth || p?.warmth || 0, notes: mine, p });
    }
    withNotes.sort((a, b) => b.notes.length - a.notes.length);

    const md = [`# 群 ${gid} · 人`, ''];
    md.push(`- 名单 ${members.length} 人，跟她说过话、记过事的 ${withNotes.length} 个`);
    md.push(`- 名单全文在 \`名单/${safe(gid)}.txt\`（要认人再查，不用读）`);
    md.push(`- 群层面的事见 \`群/${safe(gid)}.md\``, '');

    for (const w of withNotes) {
      const names = [...(w.p?.names || [])].filter(Boolean);
      const label = w.name || names[0] || '未署名';
      md.push(`## ${label} · ${w.uid} · 熟 ${Number(w.warmth || 0).toFixed(1)}`, '');
      const recent = w.notes.filter((n) => n.who && n.who !== label).slice(-1)[0];
      if (recent) md.push(`> 最近说过：${clip(recent.txt, 40)}`);
      const otherRooms = [...(w.p?.rooms || [])].filter((r) => r !== scope);
      if (otherRooms.length) {
        md.push(`- 别处也见过：${otherRooms.map((r) => (r.startsWith('g:') ? `群 ${r.slice(2)}` : '私聊')).join('、')}`);
      }
      for (const n of w.notes.slice(-20)) md.push(`- ${day(n.at)} ${clip(n.txt)}`);
      md.push('');
      const gp = (sc.promises || []).filter((q) => String(q.who || '') === label || String(q.who || '') === w.uid);
      if (gp.length) {
        md.push('应下的：', '');
        for (const q of gp) md.push(`- ${day(q.at)} ${clip(q.what, 60)}（${q.state === 'open' ? '还没做' : '已了'}）`);
        md.push('');
      }
      index.push(
        `- ${label} ${w.uid} | 群${gid} ${w.notes.length}条 | ${clip(w.notes.slice(-1)[0]?.txt, 34)}`,
      );
    }

    writeFileSync(join(outRoot, '人', '群', `${safe(gid)}.md`), `${md.join('\n')}\n`, 'utf8');
    overview.push(`- 群 ${gid}：${members.length} 人，有记忆 ${withNotes.length}`);
    peopleCount += members.length;
  }

  // —— 私聊过的人，一人一档 ——
  for (const [scope, sc] of privateScopes) {
    const uid = scope.slice(2);
    const p = people.get(uid);
    const name = [...(p?.names || [])].filter(Boolean)[0] || '';
    const dir = join(root, 'people', uid);
    const profilePath = join(dir, 'profile.json');
    const aboutPath = join(dir, '关于他.md');
    const profile = existsSync(profilePath)
      ? JSON.parse(readFileSync(profilePath, 'utf8').replace(/^\uFEFF/, ''))
      : null;
    const notes = sc.notes || [];
    const promises = sc.promises || [];

    const md = [`# ${name || '未署名'} · ${uid}`, ''];
    // 顶部一句摘要：她扫一眼就能想起来这人是谁
    const bits = [];
    if (profile?.role) bits.push(profile.role);
    bits.push(`熟 ${Number(p?.warmth || 0).toFixed(1)}`);
    if (notes.length) bits.push(`聊过 ${notes.length} 次`);
    if (promises.some((q) => q.state === 'open')) bits.push(`还欠 ${promises.filter((q) => q.state === 'open').length} 件`);
    md.push(`> ${bits.join(' · ')}`);
    if (notes.length) md.push(`> 最近：${oneLine(notes, 2)}`);
    md.push('');

    if (profile && (profile.name || profile.role)) {
      md.push('## 档案', '');
      if (profile.name) md.push(`- 称呼：${profile.name}`);
      if (profile.role) md.push(`- 身份：${profile.role}`);
      for (const [k, v] of Object.entries(profile.prefs || {})) md.push(`- ${k}：${clip(v, 40)}`);
      md.push('');
    }
    if (existsSync(aboutPath)) md.push('## 关于他（手记）', '', clip(readFileSync(aboutPath, 'utf8').trim(), 300), '');
    if (notes.length) {
      md.push('## 说过的事', '');
      const tail = notes.slice(-25);
      for (const n of tail) md.push(`- ${day(n.at)} ${clip(n.txt)}`);
      if (notes.length > tail.length) md.push(`- （更早的 ${notes.length - tail.length} 条略）`);
      md.push('');
    }
    if (promises.length) {
      md.push('## 答应过他的', '');
      for (const q of promises) md.push(`- ${day(q.at)} ${clip(q.what, 60)}（${q.state === 'open' ? '还没做' : '已了'}）`);
      md.push('');
    }
    const fileName = `${safe(`${uid}_${name || '未署名'}`)}.md`;
    writeFileSync(join(outRoot, '人', '私聊', fileName), `${md.join('\n')}\n`, 'utf8');
    index.push(`- ${name || uid} ${uid} | 私聊 ${notes.length}条 → 人/私聊/${fileName}`);
    overview.push(`- 私聊 ${name || uid}：${notes.length} 条`);
  }

  // —— 群层面的事 ——
  for (const [scope, sc] of groupScopes) {
    const gid = scope.slice(2);
    const groupNotes = (sc.notes || []).filter((n) => !n.u);
    const md = [`# 群 ${gid} · 事`, ''];
    md.push(`- 名单 ${Object.keys(sc.members || {}).length} 人 → \`人/群/${safe(gid)}.md\``);
    md.push(`- 没落到人头的群事 ${groupNotes.length} 条，应下的 ${(sc.promises || []).length} 件`, '');
    if (groupNotes.length) {
      md.push('## 群里发生的事', '');
      for (const n of groupNotes.slice(-20)) md.push(`- ${day(n.at)} ${n.who || '某人'}：${clip(n.txt)}`);
      md.push('');
    }
    if ((sc.promises || []).length) {
      md.push('## 群里应下的', '');
      for (const q of sc.promises) md.push(`- ${day(q.at)} ${q.who || ''}：${clip(q.what, 60)}（${q.state === 'open' ? '还没做' : '已了'}）`);
      md.push('');
    }
    writeFileSync(join(outRoot, '群', `${safe(gid)}.md`), `${md.join('\n')}\n`, 'utf8');
    if (!groupNotes.length && !(sc.promises || []).length) index.push(`- 群${gid} | 群事 0 条`);
  }

  overview.push('', '## 怎么读', '');
  overview.push('- 想知道某个人 → 先看 `索引.md`，一行一条，带 QQ 号，grep 就能定位。');
  overview.push('- 群里的记忆按人分桶，写在对应群的人档里；群里别人的事不会变成她对你的了解。');
  overview.push('- 私聊只进私聊档，不并进群档。没落到人头上的群事写在 `群/<群号>.md`。');
  overview.push('- 人名名单只在 `名单/<群号>.txt`，不进正文，省得每次读档都要吃掉一堆名字。');

  writeFileSync(join(outRoot, '索引.md'), `${index.join('\n')}\n`, 'utf8');
  writeFileSync(join(outRoot, '总览.md'), `${overview.join('\n')}\n`, 'utf8');

  logger?.info?.(`记忆档案已整理：${peopleCount} 人、${groupScopes.length} 个群 → ${outRoot}`);
  return { people: peopleCount, groups: groupScopes.length, dir: outRoot };
}
