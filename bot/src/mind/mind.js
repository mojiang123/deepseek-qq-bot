import { existsSync, mkdirSync, openSync, closeSync, fsyncSync, readFileSync, readdirSync, readSync, renameSync, statSync, writeSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { MindStore, formatDate } from './store.js';
import { writeDossier } from './dossier.js';

/** 分辨率档位：0 细节 / 1 概括 / 2 关键词 / 3 残影 */
const RES_WEIGHT = [1, 0.7, 0.4, 0.1];

function ageDays(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return 999;
  return Math.max(0, (Date.now() - t) / 86400000);
}

/** 对外永远只说模糊时间 */
export function fuzzyTime(iso) {
  const d = ageDays(iso);
  if (d < 1) return '今天';
  if (d < 3) return '前两天';
  if (d < 10) return '上周';
  if (d < 40) return '上个月';
  return '很久之前';
}

function shorten(text, max = 14) {
  const s = String(text || '')
    .replace(/[\s，。！？、,.!?（）()【】「」“”"'‘’]/g, '·')
    .replace(/·{2,}/g, '·')
    .replace(/^·|·$/g, '');
  if (!s) return '';
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function bigrams(text) {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[^0-9a-z\u4e00-\u9fff]/g, '');
  const set = new Set();
  for (let i = 0; i < clean.length - 1; i += 1) set.add(clean.slice(i, i + 2));
  if (clean.length === 1) set.add(clean);
  return set;
}

function overlap(a, b) {
  let n = 0;
  for (const g of a) if (b.has(g)) n += 1;
  return n;
}

/** 分辨率：按年龄降档，强情绪/承诺/钉住的人档不降 */
function resolutionOf(note) {
  const days = ageDays(note.at);
  if (note.pin) return 0;
  if (note.k === 'promise' || note.emo === true) return days > 90 ? 3 : days > 45 ? 2 : days > 10 ? 1 : 0;
  if (days <= 3) return 0;
  if (days <= 14) return 1;
  if (days <= 45) return 2;
  return 3;
}

function isNoise(text) {
  const s = String(text || '').trim();
  if (s.length < 2) return true;
  if (/^[0-9\s·，。！？、,.!?~～\-_=+*#@$%^&()]{1,}$/.test(s)) return true;
  if (/^(哈+|嗯+|哦+|好+|6+|收到|\+1|草|笑死|哈哈哈)$/i.test(s)) return true;
  return false;
}

/**
 * 记忆引擎（真人版）：印象 / 事件 / 情绪 / 承诺 / 梗
 * - 流水全量进 raw（按天，封盘防改）
 * - 她只把自己标记的东西放进"脑子里"（notes / people / promises）
 * - 注入只给极短索引，需要细节时她自己 [[想]]
 */
export class MindEngine {
  constructor({ root, config, logger }) {
    this.root = root;
    this.logger = logger;
    this.cfg = config.mind || {};
    this.enabled = this.cfg.enabled !== false;
    const dataRoot = join(root, 'data', 'mind');
    this.store = new MindStore({ root: dataRoot, logger });
    this.statePath = join(dataRoot, 'index', 'state.json');
    this.notesDir = join(dataRoot, 'notes');
    this.state = { scopes: {} };
    this.lastObserved = new Map();
    this.briefCache = new Map();
    this.load();
    this.rehydrate();
  }

  load() {
    try {
      if (existsSync(this.statePath)) {
        const raw = JSON.parse(readFileSync(this.statePath, 'utf8').replace(/^\uFEFF/, ''));
        if (raw && raw.scopes) this.state = raw;
      }
    } catch (err) {
      this.logger?.warn?.(`记忆状态读取失败：${err.message}`);
    }
  }

  /**
   * 每条记忆一产生就 append 到 data/mind/notes/<scope>.jsonl 并 fsync。
   * state.json 只是快照；断电、进程被杀、快照写坏，都从这里补回来。
   */
  journalPath(scopeName) {
    if (!existsSync(this.notesDir)) mkdirSync(this.notesDir, { recursive: true });
    return join(this.notesDir, `${String(scopeName).replace(/[:/\\]/g, '_')}.jsonl`);
  }

  /** 上次断电可能把最后一行写了一半，续写前先补个换行，别把新记录粘成一坨 */
  ensureNewline(p) {
    try {
      if (!existsSync(p)) return;
      const st = statSync(p);
      if (!st.size) return;
      const fd = openSync(p, 'r');
      let last = 10;
      try {
        const buf = Buffer.alloc(1);
        readSync(fd, buf, 0, 1, st.size - 1);
        last = buf[0];
      } finally {
        closeSync(fd);
      }
      if (last !== 10) appendFileSync(p, '\n');
    } catch {
      // 读不出来就照写，顶多丢一条
    }
  }

  appendRecord(scopeName, record) {
    try {
      const p = this.journalPath(scopeName);
      this.ensureNewline(p);
      const fd = openSync(p, 'a');
      try {
        writeSync(fd, `${JSON.stringify(record)}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      return true;
    } catch (err) {
      this.logger?.warn?.(`记忆落盘失败：${err.message}`);
      return false;
    }
  }

  appendNote(scopeName, note) {
    return this.appendRecord(scopeName, { t: new Date().toISOString(), op: 'add', note });
  }

  /** 承诺也是记忆，单独记一种 op */
  appendPromise(scopeName, promise) {
    return this.appendRecord(scopeName, { t: new Date().toISOString(), op: 'promise', promise });
  }

  /** 删除也要留痕，不然重启会把它救回来 */
  appendDelete(scopeName, ids) {
    if (!ids || !ids.length) return false;
    return this.appendRecord(scopeName, { t: new Date().toISOString(), op: 'del', ids });
  }

  /** 办完了也要留痕，重启回放时才知道这条已经划掉了 */
  appendFulfil(scopeName, ids) {
    if (!ids || !ids.length) return false;
    return this.appendRecord(scopeName, { t: new Date().toISOString(), op: 'fulfil', ids });
  }

  /** 启动时按日志补齐：state.json 落后或损坏，都能从 notes/*.jsonl 恢复 */
  rehydrate() {
    try {
      if (!existsSync(this.notesDir)) return 0;
      const files = readdirSync(this.notesDir).filter((f) => f.endsWith('.jsonl'));
      let recovered = 0;
      for (const f of files) {
        const scopeName = f.replace(/\.jsonl$/, '').replace('_', ':');
        const p = join(this.notesDir, f);
        const records = [];
        try {
          for (const line of readFileSync(p, 'utf8').split('\n')) {
            if (!line.trim()) continue;
            try {
              records.push(JSON.parse(line));
            } catch {
              // 断电时最后一行可能写了一半，跳过
            }
          }
        } catch {
          continue;
        }
        const sc = this.scope(scopeName);
        const have = new Set(sc.notes.map((n) => n.id));
        const haveP = new Set((sc.promises || []).map((x) => x.id));
        const deleted = new Set();
        const done = new Set();
        for (const r of records) {
          if (r.op === 'del' && Array.isArray(r.ids)) r.ids.forEach((id) => deleted.add(id));
          if (r.op === 'fulfil' && Array.isArray(r.ids)) r.ids.forEach((id) => done.add(id));
        }
        if (deleted.size) {
          sc.notes = sc.notes.filter((n) => !deleted.has(n.id));
          sc.promises = (sc.promises || []).filter((x) => !deleted.has(x.id));
        }
        for (const r of records) {
          if (r.op === 'add' && r.note && r.note.id && !have.has(r.note.id) && !deleted.has(r.note.id)) {
            sc.notes.push(r.note);
            have.add(r.note.id);
            recovered += 1;
          }
          if (r.op === 'promise' && r.promise && r.promise.id && !haveP.has(r.promise.id) && !deleted.has(r.promise.id)) {
            sc.promises.push(r.promise);
            haveP.add(r.promise.id);
            recovered += 1;
          }
        }
        if (done.size) {
          for (const p of sc.promises || []) {
            if (done.has(p.id) && p.state !== 'done') {
              p.state = 'done';
              p.doneAt = p.doneAt || new Date().toISOString();
            }
          }
        }
      }
      if (recovered) {
        this.save();
        this.logger?.info?.(`记忆日志补齐 ${recovered} 条（上次没写进快照的）`);
      }
      return recovered;
    } catch (err) {
      this.logger?.warn?.(`记忆日志恢复失败：${err.message}`);
      return 0;
    }
  }

  save() {
    try {
      const dir = join(this.root, 'data', 'mind', 'index');
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      const tmp = `${this.statePath}.tmp`;
      const fd = openSync(tmp, 'w');
      try {
        writeSync(fd, JSON.stringify(this.state));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.statePath);
      this.autoExport();
    } catch (err) {
      this.logger?.warn?.(`记忆状态保存失败：${err.message}`);
    }
  }

  /** 记忆一有变化就排个队，45 秒内合并成一次导出，人档群档自己跟着更新 */
  autoExport() {
    if (!this.enabled) return;
    if (this._exportTimer) clearTimeout(this._exportTimer);
    this._exportTimer = setTimeout(() => {
      this._exportTimer = null;
      try {
        writeDossier({ root: join(this.root, 'data', 'mind'), state: this.state, logger: this.logger });
      } catch (err) {
        this.logger?.warn?.(`档案自动写入失败：${err.message}`);
      }
    }, 45000);
    this._exportTimer.unref?.();
  }

  scope(name) {
    if (!this.state.scopes[name]) {
      this.state.scopes[name] = { people: {}, notes: [], promises: [], digest: '' };
    }
    const s = this.state.scopes[name];
    if (!s.people) s.people = {};
    if (!s.members) s.members = {};
    if (!Array.isArray(s.notes)) s.notes = [];
    if (!Array.isArray(s.promises)) s.promises = [];
    return s;
  }

  /** 群聊作用域（g:开头）才会按人分桶，私聊天然只有一个人 */
  isGroupScope(name) {
    return String(name || '').startsWith('g:');
  }

  /** 取/建某人的独立档案：以 QQ 为准，昵称只当显示名 */
  memberOf(scopeName, uid, name) {
    if (!uid) return null;
    const sc = this.scope(scopeName);
    const key = String(uid);
    if (!sc.members[key]) {
      sc.members[key] = { uid: key, name: '', imp: '', warmth: 0, lastAt: new Date().toISOString(), notes: 0 };
    }
    const m = sc.members[key];
    if (name) m.name = String(name).slice(0, 24);
    m.lastAt = new Date().toISOString();
    return m;
  }

  /** 群名单落到群档里：只补名字，不动熟悉度和笔记 */
  rememberRoster(scopeName, members = []) {
    if (!this.enabled || !this.isGroupScope(scopeName) || !members.length) return 0;
    const sc = this.scope(scopeName);
    let changed = 0;
    for (const m of members) {
      if (!m || !m.qq) continue;
      const key = String(m.qq);
      const cur = sc.members[key];
      if (!cur) {
        sc.members[key] = { uid: key, name: String(m.name || '').slice(0, 24), imp: '', warmth: 0, lastAt: new Date().toISOString(), notes: 0 };
        changed += 1;
      } else if (m.name && cur.name !== String(m.name).slice(0, 24)) {
        cur.name = String(m.name).slice(0, 24);
        changed += 1;
      }
    }
    if (changed) this.save();
    return changed;
  }

  /** 群体里只看自己那一桶，别人说过什么不算他知道的 */
  mineFilter(scopeName, who, uid) {
    if (!this.isGroupScope(scopeName) || !uid) return () => true;
    const id = String(uid);
    return (n) => {
      if (n.u) return String(n.u) === id;
      return who ? n.who === who : false;
    };
  }

  /**
   * 同一个人在别的场合留下的记忆：换群、换私聊，都不至于从头认识。
   * 只认"这个人自己说的/关于他的"，事无巨细的隐私一律不过河。
   */
  crossScopeNotes(scopeName, { who, uid, limit = 4 } = {}) {
    if (!uid && !who) return [];
    if (this.cfg.crossScope === false) return [];
    const id = String(uid || '');
    const tooPrivate = /(手机|iQOO|vivo|机型|住址|住哪|地址|身份证|银行卡|卡号|密码|机器|配置|显卡|CPU|内存|硬盘)/i;
    const out = [];
    for (const [name, sc] of Object.entries(this.state.scopes || {})) {
      if (name === scopeName) continue;
      for (const n of sc.notes || []) {
        if (!n || !n.txt || tooPrivate.test(n.txt)) continue;
        const hitUid = id && n.u && String(n.u) === id;
        const hitWho = who && n.who === who;
        if (!hitUid && !hitWho) continue;
        if (n.pin) continue; // 钉住的人档条目另走 profileBrief，别重复
        out.push({ txt: n.txt, at: n.at || '', from: name.startsWith('g:') ? '群' : '私聊' });
      }
    }
    return out.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0)).slice(0, limit);
  }

  /** 人档目录：data/mind/people/<qq>/ */
  peopleDir(qq) {
    return join(this.root, 'data', 'mind', 'people', String(qq));
  }

  /**
   * 群里被本人点名时，给他一份"私下认得"的摘要：只挑不伤人的几块，别整份倒出来。
   * 只在当前开口的人就是他本人时才注入，别人说话一个字都不带。
   */
  profileBrief(uid, { maxChars = 260 } = {}) {
    const id = String(uid || '');
    if (!id) return '';
    const file = join(this.peopleDir(id), 'profile.json');
    if (!existsSync(file)) return '';
    try {
      const mtime = statSync(file).mtimeMs;
      const hit = this.briefCache.get(id);
      if (hit && hit.mtime === mtime) return hit.text;
      const profile = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      // 每块只取头两条：够她认出人，又不至于把档案背出来
      // 第三列 true 的是"只有她自己知道"的，群里不许说出去
      const wanted = [
        ['基本情况', 2, false],
        ['脾气与情绪', 2, false],
        ['他怎么说话', 2, false],
        ['手上的项目', 1, false],
        ['审美与偏好', 1, false],
        ['他跟她的关系', 2, true],
      ];
      const out = [];
      const secret = [];
      // 机器、住址、证件这类，连摘要都不进：群里一个字都不带出去
      const tooPrivate = /(手机|iQOO|vivo|机型|住址|住哪|地址|身份证|银行卡|密码|卡号)/i;
      for (const [name, take, isSecret] of wanted) {
        const sec = (profile.sections || []).find((s) => s.name === name && !s.fict);
        if (!sec) continue;
        for (const it of (sec.items || []).slice(0, take)) {
          const line = String(it).trim();
          if (!line || tooPrivate.test(line)) continue;
          if (isSecret) secret.push(line);
          else out.push(line);
        }
      }
      // 公开的先写，超了截；私密的只留一条，单独挂在尾巴上
      let text = out.join('；');
      if (text.length > maxChars) text = `${text.slice(0, maxChars - 1)}…`;
      if (secret.length) text += `；〔只有你知道〕${secret[0].slice(0, 60)}`;
      this.briefCache.set(id, { mtime, text });
      return text;
    } catch {
      return '';
    }
  }

  /** 把 profile.json 同步进记忆索引：钉住，不随时间淡掉，也不被日常清理删 */
  syncPeopleProfile(qq, { scopeName } = {}) {
    try {
      const p = join(this.peopleDir(qq), 'profile.json');
      if (!existsSync(p)) return 0;
      const profile = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
      const name = scopeName || `p:${qq}`;
      const sc = this.scope(name);
      sc.notes = sc.notes.filter((n) => !String(n.id || '').startsWith('pf-'));
      let i = 0;
      let secIdx = 0;
      for (const sec of profile.sections || []) {
        secIdx += 1;
        for (const txt of sec.items || []) {
          i += 1;
          sc.notes.push({
            id: `pf-${i}`,
            k: 'person',
            who: '他',
            sec: secIdx,
            txt: `${sec.fict ? '[剧情] ' : ''}${txt}`.slice(0, 100),
            at: profile.updatedAt ? `${profile.updatedAt}T00:00:00+08:00` : new Date().toISOString(),
            hits: 0,
            pin: true,
            keep: true,
            src: 'profile',
          });
        }
      }
      this.memberOf(name, qq, profile.displayName || '他');
      this.save();
      return i;
    } catch (err) {
      this.logger?.warn?.(`人档同步失败：${err.message}`);
      return 0;
    }
  }

  /** 从人档目录的细记忆里翻（不进索引，只在被问时用）。必须指定 qq，不传就当没有 */
  recallPeopleFiles(topic, limit = 3, qq = '') {
    const target = bigrams(topic);
    if (!target.size) return [];
    if (!qq) return []; // 人档是私聊里攒的，没有明确对象就不翻，别扫全目录
    const need = target.size <= 2 ? 1 : 2;
    const base = join(this.root, 'data', 'mind', 'people');
    if (!existsSync(base)) return [];
    let dirs = [];
    try {
      dirs = [String(qq)];
    } catch {
      return [];
    }
    const out = [];
    for (const d of dirs) {
      const p = join(base, d, 'memories.jsonl');
      if (!existsSync(p)) continue;
      let lines = [];
      try {
        lines = readFileSync(p, 'utf8').split('\n');
      } catch {
        continue;
      }
      for (const line of lines) {
        if (!line.trim()) continue;
        let r;
        try {
          r = JSON.parse(line);
        } catch {
          continue;
        }
        if (!r.txt) continue;
        const s = overlap(target, bigrams(r.txt));
        if (s >= need) out.push({ txt: r.fict ? `[剧情] ${r.txt}` : r.txt, at: r.at, score: s });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit);
  }

  /** 群/私聊全量流水落盘（不进她的脑子，只做真相层） */
  observe(scopeName, { who, text, at = new Date().toISOString() }) {
    if (!this.enabled) return false;
    const s = String(text || '').trim();
    if (isNoise(s)) return false;
    const last = this.lastObserved.get(scopeName);
    if (last && last.text === s && Date.now() - last.ms < 120000) return false; // 复读
    this.lastObserved.set(scopeName, { text: s, ms: Date.now() });
    try {
      this.store.append({ k: 'event', who, txt: s.slice(0, 300), scope: scopeName });
      return true;
    } catch (err) {
      this.logger?.warn?.(`流水写入失败：${err.message}`);
      return false;
    }
  }

  /** 组装注入内容：一份极短索引 + 关系温度 */
  buildContext(scopeName, { who, uid } = {}) {
    if (!this.enabled) return { indexText: '', relationText: '', tokens: 0 };
    const sc = this.scope(scopeName);
    const mine = this.mineFilter(scopeName, who, uid);
    const group = this.isGroupScope(scopeName);
    if (uid) this.memberOf(scopeName, uid, who);
    const now = Date.now();

    const scoredAll = sc.notes
      .filter(mine)
      .map((n) => {
        const res = resolutionOf(n);
        const recency = Math.exp(-ageDays(n.at) / (this.cfg.recencyHalfLifeDays ?? 30));
        const heat = RES_WEIGHT[res] * (1 + (n.hits || 0) * 0.3) * (0.4 + 0.6 * recency);
        return { n, res, heat };
      })
      .sort((a, b) => b.heat - a.heat);

    // 人档钉住的条目每个维度只出一条，别把整个索引占满
    const size = this.cfg.indexSize ?? 15;
    const pinCap = this.cfg.pinIndexSize ?? 8;
    const groups = new Map();
    for (const item of scoredAll) {
      if (!item.n.pin) continue;
      const key = item.n.sec ?? 0;
      if (!groups.has(key)) groups.set(key, item);
      if (groups.size >= pinCap) break;
    }
    const pinned = [...groups.values()];
    const others = scoredAll.filter((x) => !x.n.pin).slice(0, Math.max(4, size - pinned.length));
    const ranked = [...pinned, ...others].slice(0, size);

    const lines = [];
    for (const item of ranked) {
      const tag = item.n.k === 'promise' ? '欠着' : item.n.k === 'person' ? '人' : '记得';
      lines.push(`·${tag} ${shorten(item.n.txt, 16)}`);
    }

    if (group && uid) {
      const m = sc.members[String(uid)];
      if (m && m.imp) lines.push(`·人 ${shorten(m.name || who || '他', 6)}：${shorten(m.imp, 12)}`);
    } else {
      const people = Object.entries(sc.people || {})
        .map(([name, p]) => ({ name, ...p, score: (p.warmth || 0) + 0.5 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
      for (const p of people) {
        if (p.imp) lines.push(`·人 ${shorten(p.name, 6)}：${shorten(p.imp, 12)}`);
      }
    }

    const openPromises = (sc.promises || [])
      .filter((p) => p.state === 'open')
      .filter((p) => !group || !uid || !p.u || String(p.u) === String(uid))
      .slice(0, 3);
    for (const p of openPromises) {
      const label = p.to ? `${shorten(p.to, 6)}：${shorten(p.what, 12)}` : shorten(p.what, 14);
      lines.push(`·欠着 ${label}`);
    }

    const indexText = lines.length ? `[你脑子里存着这些]\n${lines.join('\n')}` : '';

    const relation = who ? this.relationOf(scopeName, who, uid) : 0;
    let relationText = '';
    if (this.cfg.relationWarmth !== false && who) {
      let warm = Object.values(sc.members || {})
        .filter((p) => !uid || p.uid !== String(uid))
        .filter((p) => (p.warmth || 0) >= 1)
        .sort((a, b) => (b.warmth || 0) - (a.warmth || 0))
        .slice(0, 5)
        .map((p) => `${p.name || p.uid}(${(p.warmth || 0).toFixed(1)})`);
      if (!warm.length) {
        warm = Object.entries(sc.people || {})
          .filter(([, p]) => (p.warmth || 0) >= 1)
          .sort((a, b) => (b[1].warmth || 0) - (a[1].warmth || 0))
          .slice(0, 5)
          .map(([n, p]) => `${n}(${(p.warmth || 0).toFixed(1)})`);
      }
      if (warm.length) relationText = `[跟这些人熟]\n${warm.join('、')}`;
      relationText += `${relationText ? '\n' : ''}[对${who}]\n${this.toneOf(relation)}`;
    }

    // 群里遇到熟人：把你私底下存的那份人档摘要带上（只给本人，别人说话不带）
    let profileText = '';
    if (group && uid) {
      const brief = this.profileBrief(uid);
      if (brief) {
        profileText =
          `[这个人你私下认得：${who || ''}]\n${brief}\n` +
          '上面这些是你自己存着的，不是当众念的清单：他在群里问起，挑不伤他的说；' +
          '标着〔只有你知道〕的一句都不许说出口；私聊里的事、手机、地址这类，一个字都别提。';
      }
    }

    // 换个地方也不至于从头认识：把他本人在别处留下来的几件事带过来
    let crossText = '';
    if (who || uid) {
      const rows = this.crossScopeNotes(scopeName, {
        who,
        uid,
        limit: this.cfg.crossScopeLimit ?? 4,
      });
      if (rows.length) {
        const lines = rows.map((r) => `·${r.from}里${r.txt.length > 26 ? `${r.txt.slice(0, 26)}…` : r.txt}`);
        crossText =
          `[你在别处也跟他打过交道]\n${lines.join('\n')}\n` +
          (group
            ? '这些是你自己记着的，他问起就自然带一句，像“你之前不是说过…”那样；别当清单念，私聊里的细节别抖到人多的地方。'
            : '这些是你自己记着的，接话时自然用，别当清单念。');
      }
    }

    return {
      indexText,
      relationText,
      profileText,
      crossText,
      tokens: Math.ceil((indexText.length + relationText.length + profileText.length + crossText.length) / 1.5),
      relation,
    };
  }

  toneOf(warmth) {
    if (warmth >= 2.5) return '极熟，随便说，可以损他、翻旧账';
    if (warmth >= 1) return '认识，随意，偶尔可以调侃';
    if (warmth > -1) return '一般，客气但简短';
    return '有点不对付，很短，少接话';
  }

  relationOf(scopeName, who, uid) {
    const sc = this.scope(scopeName);
    if (uid && sc.members && sc.members[String(uid)]) {
      return sc.members[String(uid)].warmth || 0;
    }
    const p = sc.people[who];
    return p && typeof p.warmth === 'number' ? p.warmth : 0;
  }

  bumpRelation(scopeName, who, delta, uid) {
    if (!who && !uid) return;
    const sc = this.scope(scopeName);
    if (!sc.people[who]) sc.people[who] = { imp: '', warmth: 0, lastAt: new Date().toISOString() };
    const p = sc.people[who];
    p.warmth = Math.max(-2, Math.min(3, (p.warmth || 0) + delta));
    p.lastAt = new Date().toISOString();
    if (uid) {
      const m = this.memberOf(scopeName, uid, who);
      if (m) m.warmth = p.warmth;
    }
  }

  /** 深入回忆：按 2-gram 重合度，从事件/印象/承诺里取细节 */
  recall(scopeName, topic, { who, uid } = {}) {
    const sc = this.scope(scopeName);
    const mine = this.mineFilter(scopeName, who, uid);
    const group = this.isGroupScope(scopeName);
    const target = bigrams(topic);
    if (!target.size) return '';

    const pool = [];
    for (const n of sc.notes) {
      if (!mine(n)) continue;
      pool.push({ txt: n.txt, at: n.at, pin: n.pin });
    }
    for (const p of sc.promises || []) {
      if (group && uid && p.u && String(p.u) !== String(uid)) continue;
      if (p.state === 'open' || p.state === 'stale') {
        pool.push({ txt: `答应了${p.to ? `${p.to}：` : ''}${p.what}`, at: p.at });
      }
    }
    for (const [name, p] of Object.entries(sc.people || {})) {
      if (group && uid && name !== who) continue;
      if (p.imp) pool.push({ txt: `${name}：${p.imp}`, at: p.lastAt || new Date().toISOString() });
    }

    const scored = pool
      .map((x) => ({ x, score: overlap(target, bigrams(x.txt)) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, this.cfg.recallTopK ?? 3);

    if (!scored.length) return '';
    return scored.map((item) => `${item.x.pin ? '一直记着' : fuzzyTime(item.x.at)}，${item.x.txt}`).join('\n');
  }

  /** 翻别处：别的群、别人的私聊里记下的事。只有被问起才翻，平时不主动提 */
  recallElsewhere(scopeName, topic, limit = 3) {
    if (this.cfg.crossRecall === false) return [];
    const target = bigrams(topic);
    if (!target.size) return [];
    const need = target.size <= 2 ? 1 : 2;
    const out = [];
    for (const [name, sc] of Object.entries(this.state.scopes)) {
      if (name === scopeName) continue;
      // 私聊永不外流，哪怕是被别人问起
      if (name.startsWith('p:')) continue;
      const pool = [];
      for (const n of sc.notes || []) pool.push({ txt: n.txt, at: n.at });
      for (const [pn, p] of Object.entries(sc.people || {})) {
        if (p.imp) pool.push({ txt: `${pn}：${p.imp}`, at: p.lastAt || new Date().toISOString() });
      }
      for (const p of sc.promises || []) {
        if (p.state === 'open' || p.state === 'stale') {
          pool.push({ txt: `答应了${p.what}`, at: p.at });
        }
      }
      for (const x of pool) {
        const s = overlap(target, bigrams(x.txt));
        if (s >= need) out.push({ txt: x.txt, at: x.at, score: s });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit);
  }

  /** 最后一层：没被标记的闲聊也躺在流水里，按关键词翻最近这些天 */
  recallRaw(topic, { days = 14, limit = 3, scope = '' } = {}) {
    if (this.cfg.rawRecall === false) return [];
    const target = bigrams(topic);
    if (!target.size) return [];
    const need = target.size <= 2 ? 1 : target.size <= 4 ? 2 : 3;
    const dates = this.store.list().slice(-days);
    const out = [];
    for (const date of dates) {
      let rows = [];
      try {
        rows = this.store.read(date) || [];
      } catch {
        continue;
      }
      for (const r of rows) {
        if (!r || r.__bad || r.k === 'mood') continue;
        // 私聊流水永不进群；群与群之间也不串。没标 scope 的老记录一律不跨会话用
        if (scope && r.scope !== scope) continue;
        const txt = String(r.txt || '');
        if (txt.length < 4) continue;
        const s = overlap(target, bigrams(txt));
        if (s >= need) out.push({ txt: `${r.who || '有人'}：${txt.slice(0, 50)}`, at: r.t || `${date}T00:00:00+08:00`, score: s });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit);
  }

  /** 记得起来就先说，想不全再往外翻——像人一样，不是查数据库 */
  recallDeep(scopeName, topic, { who, uid, limit = 3 } = {}) {
    const local = this.recall(scopeName, topic, { who, uid });
    const lines = local ? local.split('\n').filter(Boolean) : [];
    if (lines.length >= limit) return lines.slice(0, limit).join('\n');

    const memory = [...lines];
    const quiet = []; // 别处听来的：知道，但不当众点破
    for (const o of this.recallPeopleFiles(topic, limit - memory.length)) {
      quiet.push(`${fuzzyTime(o.at)}，${o.txt}`);
    }
    const need = limit - memory.length - quiet.length;
    for (const o of this.recallElsewhere(scopeName, topic, Math.max(0, need))) {
      quiet.push(`${fuzzyTime(o.at)}，${o.txt}`);
    }
    if (memory.length + quiet.length < limit) {
      for (const r of this.recallRaw(topic, {
        limit: limit - memory.length - quiet.length,
        scope: scopeName,
      })) {
        quiet.push(`${fuzzyTime(r.at)}，${r.txt}`);
      }
    }
    if (!quiet.length) return memory.slice(0, limit).join('\n');
    for (const q of quiet) memory.push(`${q} 〔别处听来的〕`);
    return memory.slice(0, limit).join('\n');
  }

  /** 解析回复里的标记，返回干净文本和标记内容 */
  parseReply(content) {
    const src = String(content || '');
    const marks = { notes: [], forgets: [], recalls: [] };
    const kept = [];

    for (const line of src.split(/\r?\n/)) {
      const m = /^\s*\[\[(记|忘|想)\]\](.*)$/.exec(line);
      if (!m) {
        kept.push(line);
        continue;
      }
      const body = m[2].trim();
      if (!body) continue;
      if (m[1] === '记') marks.notes.push(body);
      else if (m[1] === '忘') marks.forgets.push(body);
      else marks.recalls.push(body);
    }

    let clean = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    // 标记也可能出现在行尾，兜底清一遍
    clean = clean.replace(/\[\[(记|忘|想)\]\][^\n]*/g, '').trim();

    return { clean, marks };
  }

  /** 把标记落到记忆里 */
  commit(scopeName, marks, { who, uid, maxNotes = 3 } = {}) {
    if (!this.enabled || !marks) return 0;
    const sc = this.scope(scopeName);
    let changed = 0;

    for (const raw of (marks.notes || []).slice(0, maxNotes)) {
      const body = String(raw).trim();
      const person = /^(?:人|人物)\s*[:：]\s*([^|｜]+)\s*[|｜]\s*(.+)$/.exec(body);
      if (person) {
        const name = person[1].trim().slice(0, 12);
        const imp = person[2].trim().slice(0, 60);
        const p = sc.people[name] || { warmth: 0, lastAt: new Date().toISOString() };
        p.imp = imp;
        p.lastAt = new Date().toISOString();
        sc.people[name] = p;
        if (uid && this.isGroupScope(scopeName)) {
          const m = this.memberOf(scopeName, uid, name);
          if (m) m.imp = imp;
        }
        changed += 1;
        continue;
      }

      const promise = /^(?:我|承诺|答应)\s*[:：]\s*(.+)$/.exec(body);
      if (promise) {
        let what = promise[1].trim().replace(/^(我)?答应(过)?/, '').trim();
        if (!what) what = promise[1].trim();
        what = what.slice(0, 60);
        sc.promises.push({
          id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
          who: who || '我',
          u: uid || '',
          to: '',
          what,
          at: new Date().toISOString(),
          state: 'open',
        });
        this.appendPromise(scopeName, sc.promises[sc.promises.length - 1]);
        changed += 1;
        continue;
      }

      const k = /^(?:事|事件)\s*[:：]\s*(.+)$/.exec(body);
      const txt = (k ? k[1] : body).trim().slice(0, 100);
      if (!txt) continue;
      sc.notes.push({
        id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
        k: 'event',
        who: who || '',
        u: uid || '',
        txt,
        at: new Date().toISOString(),
        hits: 0,
      });
      this.appendNote(scopeName, sc.notes[sc.notes.length - 1]);
      changed += 1;
    }

    for (const kw of (marks.forgets || []).slice(0, 2)) {
      const key = String(kw).trim();
      if (!key) continue;
      const before = sc.notes.length;
      const removedIds = sc.notes.filter((n) => n.txt.includes(key)).map((n) => n.id);
      sc.notes = sc.notes.filter((n) => !n.txt.includes(key));
      if (sc.notes.length !== before) {
        this.appendDelete(scopeName, removedIds);
        changed += 1;
      }
    }

    if (changed) this.save();
    return changed;
  }

  /** 规则兜底：模型没标记时，把明显的约定/计划强制记下来 */
  autoNote(scopeName, { who, uid, text, replyText = '' }) {
    if (!this.enabled) return 0;
    const s = String(text || '');
    const said = String(replyText || '');
    const sc = this.scope(scopeName);

    // 1) 承诺类：只认「她自己说的」我帮你查 / 回头给你发；
    //    用户说"我帮你查查"是他要帮她，不是她欠着，别记成债务
    const pm = /(我|回头|待会|晚点)(帮你|给你|替你|去帮你|去给你)([^，。！？\s]{1,16})/.exec(said);
    if (pm) {
      const what = `${pm[2]}${pm[3]}`.replace(/^(帮你|给你|替你)/, '').trim();
      if (!what) return 0;
      const dup = (sc.promises || []).some(
        (p) => ageDays(p.at) < 2 && overlap(bigrams(what), bigrams(p.what)) >= 2,
      );
      if (dup) return 0;
      sc.promises.push({
        id: `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
        who: who || '我',
        u: uid || '',
        to: '',
        what: what.slice(0, 50),
        at: new Date().toISOString(),
        state: 'open',
      });
      this.appendPromise(scopeName, sc.promises[sc.promises.length - 1]);
      this.save();
      return 1;
    }

    // 2) 计划类：下个月十号要交房租
    const m = /(今天|明天|后天|下周|下个月|这个月|周末|月底|\d{1,2}\s*号)[^，。！？]{0,12}(要|得|准备|考|去|见|约|交|做|面试|上班|开学|搬家)/.exec(
      s,
    );
    if (!m) return 0;

    const timeWord = m[1];
    const mine = this.mineFilter(scopeName, who, uid);
    // 同一时间词今天已经记过，就别重复记
    for (const n of sc.notes) {
      if (!mine(n)) continue;
      if (n.k === 'event' && ageDays(n.at) < 1 && n.txt.includes(timeWord)) return 0;
    }

    sc.notes.push({
      id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      k: 'event',
      who: who || '',
      u: uid || '',
      txt: s.slice(0, 40),
      at: new Date().toISOString(),
      hits: 0,
    });
    this.appendNote(scopeName, sc.notes[sc.notes.length - 1]);
    this.save();
    return 1;
  }

  /** 标记一次"被提起"，让她更记得 */
  touch(scopeName, keywords) {
    const sc = this.scope(scopeName);
    const target = bigrams(keywords);
    for (const n of sc.notes) {
      if (overlap(target, bigrams(n.txt)) > 0) {
        n.hits = (n.hits || 0) + 1;
      }
    }
  }

  /** 每日整理：清理过老条目、衰减关系、标陈旧承诺 */
  organize(date = formatDate()) {
    if (!this.enabled) return { removed: 0, sealed: false };
    let removed = 0;
    for (const [name, sc] of Object.entries(this.state.scopes)) {
      const keep = [];
      const dropped = [];
      for (const n of sc.notes) {
        const days = ageDays(n.at);
        if (!n.keep && days > (this.cfg.keepRawDays ?? 45)) {
          removed += 1;
          if (n.id) dropped.push(n.id);
        } else keep.push(n);
      }
      sc.notes = keep;
      if (dropped.length) this.appendDelete(name, dropped);

      for (const p of Object.values(sc.people)) {
        const idle = ageDays(p.lastAt || new Date().toISOString());
        if (idle > 30) p.warmth = Math.max(-2, (p.warmth || 0) - 0.5);
      }

      for (const p of sc.promises) {
        if (p.state === 'open' && ageDays(p.at) > 14) p.state = 'stale';
      }
    }
    this.save();
    return { removed, sealed: false };
  }

  /** 封盘某天（默认昨天） */
  sealDay(date) {
    try {
      if (!existsSync(this.store.rawPath(date))) return false;
      if (this.store.isSealed(date)) return false;
      this.store.seal(date);
      return true;
    } catch (err) {
      this.logger?.warn?.(`封盘 ${date} 失败：${err.message}`);
      return false;
    }
  }

  verifyAll() {
    return this.store.verifyAll();
  }

  raw(date) {
    return this.store.read(date);
  }

  listDays() {
    return this.store.list();
  }

  stats(scopeName) {
    const sc = this.scope(scopeName);
    return {
      notes: sc.notes.length,
      people: new Set([...Object.keys(sc.people), ...Object.keys(sc.members || {})]).size,
      promises: (sc.promises || []).filter((p) => p.state === 'open').length,
      days: this.store.list().length,
    };
  }

  /** 她真把事情办完了：把对得上的欠账划掉，留痕，重启不会复活 */
  fulfil(scopeName, keyword) {
    const k = String(keyword || '').trim();
    if (!k) return 0;
    const sc = this.scope(scopeName);
    const hits = (sc.promises || []).filter(
      (p) => p.state === 'open' && String(p.what || '').includes(k),
    );
    if (!hits.length) return 0;
    const ids = [];
    for (const p of hits) {
      p.state = 'done';
      p.doneAt = new Date().toISOString();
      if (p.id) ids.push(p.id);
    }
    this.appendFulfil(scopeName, ids);
    this.save();
    return hits.length;
  }

  forget(scopeName, keyword) {
    const sc = this.scope(scopeName);
    if (!keyword) {
      const ids = [...sc.notes.map((n) => n.id), ...(sc.promises || []).map((p) => p.id)].filter(Boolean);
      sc.notes = [];
      sc.promises = [];
      this.appendDelete(scopeName, ids);
      this.save();
      return 'notes-all';
    }
    const n0 = sc.notes.length;
    const p0 = (sc.promises || []).length;
    const goneIds = [
      ...sc.notes.filter((n) => n.txt.includes(keyword)).map((n) => n.id),
      ...(sc.promises || []).filter((p) => p.what.includes(keyword)).map((p) => p.id),
    ].filter(Boolean);
    sc.notes = sc.notes.filter((n) => !n.txt.includes(keyword));
    sc.promises = (sc.promises || []).filter((p) => !p.what.includes(keyword));
    if (goneIds.length) this.appendDelete(scopeName, goneIds);
    this.save();
    return `${n0 - sc.notes.length}条记忆，${p0 - sc.promises.length}条承诺`;
  }
}
