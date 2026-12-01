// 归档抽取：她说完话之后，另起一次小调用，自己把该记的写进长期记忆。
// 只在刚过去这一小段对话里找「稳定事实 / 计划约定 / 她应下的事」，
// 不占正文的 token（不挤她的回复），也不会往聊天里发任何东西。

const WAIT_MS = 12_000; // 同一段对话先攒一会，连说几句只抽一次
const COOLDOWN_MS = 60_000; // 同一个群/私聊两次抽取之间至少隔一分钟
const MAX_LINES = 6;

const SYS = [
  '你在给自己记笔记。只输出标记行，不解释、不复述。',
  '从下面这段对话里挑出值得长期记住的：',
  '- 关于这个人稳定的事：身份、在做什么、喜好、习惯、在意的东西',
  '- 他明确说过的计划、时间、约定（“明天要…”“下周…”“说好了…”）',
  '- 你自己应下的事（你说了“我帮你”“我记着”“回头…”）',
  '不记：天气、打招呼、随口一句情绪、一次性的闲聊、上面「已经记过的」里已经有的。',
  '格式，一行一条，最多三条：',
  '[[记]] 一句话',
  '[[记]] 人：名字 | 印象（只有他主动讲自己时才用）',
  '[[记]] 我：答应…',
  '一条都不值得就只输出 [[无]]',
].join('\n');

const bigrams = (s) => {
  const t = String(s || '').replace(/[\s，。！？、,.!?;:：；"'“”‘’（）()]/g, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2));
  return out;
};
const alike = (a, b) => {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return String(a).trim() === String(b).trim();
  let hit = 0;
  for (const x of A) if (B.has(x)) hit += 1;
  return hit / Math.min(A.size, B.size) >= 0.6;
};

export class Archiver {
  constructor({ llm, mind, logger }) {
    this.llm = llm;
    this.mind = mind;
    this.logger = logger;
    this.buf = new Map(); // scope -> { lines:[], who, uid, timer }
    this.lastRun = new Map();
    this.running = new Set();
  }

  /** 每次她说完话丢进来，攒够 WAIT_MS 再抽 */
  push(scopeName, { who, uid, lines = [] }) {
    if (!this.mind?.enabled) return;
    const clean = lines.filter((l) => String(l || '').trim()).slice(-MAX_LINES);
    if (!clean.length) return;
    const prev = this.buf.get(scopeName);
    const item = {
      who: prev?.who || who || '',
      uid: prev?.uid || uid || '',
      lines: [...(prev?.lines || []), ...clean].slice(-MAX_LINES),
    };
    clearTimeout(prev?.timer);
    const timer = setTimeout(() => {
      this.buf.delete(scopeName);
      this.flush(scopeName, item).catch((err) => this.logger?.warn?.(`[归档] ${scopeName} 抽取失败：${err.message}`));
    }, WAIT_MS);
    timer.unref?.();
    this.buf.set(scopeName, { ...item, timer });
  }

  /** 真要抽这一次：读已记过的 → 让模型挑 → 去重 → 落盘 */
  async flush(scopeName, item) {
    if (!this.mind?.enabled) return 0;
    if (this.running.has(scopeName)) return 0;
    const now = Date.now();
    if (now - (this.lastRun.get(scopeName) || 0) < COOLDOWN_MS) return 0;

    const sc = this.mind.scope(scopeName);
    const known = (sc.notes || []).slice(-10).map((n) => n.txt);
    if (!known.length && !item.lines.length) return 0;

    const user = [
      known.length ? `[已经记过的]\n${known.map((t) => `- ${t}`).join('\n')}` : '[已经记过的]\n（还没有）',
      '',
      '[这段对话]',
      ...item.lines,
    ].join('\n');

    this.running.add(scopeName);
    try {
      const res = await this.llm.chat(
        [
          { role: 'system', content: SYS },
          { role: 'user', content: user },
        ],
        { maxTokens: 300, temperature: 0.4, thinking: false },
      );
      this.lastRun.set(scopeName, Date.now());
      const raw = String(res.content || '').trim();
      if (!raw || /^\s*\[\[无\]\]/.test(raw) || raw === '无') {
        this.logger?.info?.(`[归档] ${scopeName} 没有值得记的`);
        return 0;
      }
      const { marks } = this.mind.parseReply(raw);
      const fresh = (marks.notes || []).filter((line) => {
        if (!line || /^无$/.test(line.trim())) return false;
        return !known.some((k) => alike(k, line));
      });
      if (!fresh.length) {
        this.logger?.info?.(`[归档] ${scopeName} 抽到的都记过了`);
        return 0;
      }
      const changed = this.mind.commit(scopeName, { notes: fresh }, {
        who: item.who,
        uid: item.uid,
        maxNotes: 3,
      });
      this.logger?.info?.(`[归档] ${scopeName} 自己记下 ${changed} 条：${fresh.map((x) => x.slice(0, 24)).join(' / ')}`);
      return changed;
    } finally {
      this.running.delete(scopeName);
    }
  }
}
