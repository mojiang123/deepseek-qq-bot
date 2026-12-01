/**
 * 她自己的闹钟：不是定时任务列表，是她答应了"八点叫你"之后真能开口。
 * 存在 data\mind\alarms.json，重启还在；到点由 bot 直接发出来。
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const TICK_MS = 30_000;
/** 停机太久的老闹钟不补响，免得一开机连着炸一串 */
const STALE_MS = 6 * 60 * 60 * 1000;

export function parseScope(scope) {
  const m = /^([pg]):(\d+)$/.exec(String(scope || ''));
  if (!m) return null;
  return m[1] === 'g'
    ? { kind: 'group', id: m[2], groupId: m[2] }
    : { kind: 'private', id: m[2], userId: m[2] };
}

export class AlarmBook {
  constructor({ root, logger, onFire }) {
    this.file = join(root, 'data', 'mind', 'alarms.json');
    this.logger = logger;
    this.onFire = onFire;
    this.items = this.load();
    this.timer = null;
  }

  load() {
    try {
      if (!existsSync(this.file)) return [];
      const arr = JSON.parse(readFileSync(this.file, 'utf8'));
      return Array.isArray(arr) ? arr.filter((x) => x && x.at) : [];
    } catch (err) {
      this.logger?.warn(`闹钟文件读不动，先当空的：${err.message}`);
      return [];
    }
  }

  save() {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(this.items.slice(-50), null, 2));
    } catch (err) {
      this.logger?.warn(`闹钟存不下：${err.message}`);
    }
  }

  add({ at, text, scope, who = '' }) {
    const item = {
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      at,
      text: String(text || '到点了'),
      scope,
      who,
      setAt: new Date().toISOString(),
      done: false,
    };
    this.items.push(item);
    this.save();
    return item;
  }

  /** 还没响的，按时间排 */
  pending() {
    return this.items.filter((i) => !i.done).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  cancel(id) {
    const hit = this.items.find((i) => i.id === id && !i.done);
    if (!hit) return false;
    hit.done = true;
    this.save();
    return true;
  }

  tick(nowMs = Date.now()) {
    let changed = false;
    for (const it of this.items) {
      if (it.done) continue;
      const at = Date.parse(it.at);
      if (!Number.isFinite(at)) {
        it.done = true;
        changed = true;
        continue;
      }
      if (at > nowMs) continue;
      it.done = true;
      it.firedAt = new Date().toISOString();
      changed = true;
      if (nowMs - at > STALE_MS) {
        this.logger?.warn(`[闹钟] 这条过期太久没响，跳过：${it.text}`);
        continue;
      }
      Promise.resolve(this.onFire(it)).catch((err) => this.logger?.warn(`[闹钟] 没说出来：${err.message}`));
    }
    if (changed) this.save();
  }

  start() {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
