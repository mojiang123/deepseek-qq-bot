import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * 会话上下文：按会话键（p:<qq> / g:<群号>）保存对话。
 * 落盘到 data/sessions.json。
 *
 * 存储不放上限：说过的话一条都不删，重启后原样回来。
 * 发模型时才按字符预算从最近往前取一段，免得把几千轮全塞进去。
 */
export class SessionStore {
  constructor({ root, logger, maxCharsPerMessage = 4000, maxContextChars = 20000 } = {}) {
    this.dir = join(root, 'data');
    this.file = join(this.dir, 'sessions.json');
    this.logger = logger;
    this.maxChars = maxCharsPerMessage;
    this.maxContext = maxContextChars;
    this.map = new Map();
    this.saveTimer = null;
    this.load();
  }

  load() {
    try {
      if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
      if (!existsSync(this.file)) return;
      const data = JSON.parse(readFileSync(this.file, 'utf8').replace(/^\uFEFF/, ''));
      for (const [key, value] of Object.entries(data || {})) {
        if (value && Array.isArray(value.messages)) {
          // 存档全量读回，不做裁剪
          this.map.set(key, { messages: value.messages });
        }
      }
      if (this.map.size) {
        const total = [...this.map.values()].reduce((n, v) => n + v.messages.length, 0);
        this.logger.info(`已恢复 ${this.map.size} 个会话上下文（共 ${total} 条，未设上限）`);
      }
    } catch (err) {
      this.logger.warn(`会话恢复失败：${err.message}`);
    }
  }

  save() {
    try {
      if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
      const obj = {};
      for (const [key, value] of this.map.entries()) obj[key] = value;
      // 先写临时文件再原子改名：断电最多丢这一次改动，不会把整个文件写成半截
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(obj), 'utf8');
      try {
        renameSync(tmp, this.file);
      } catch {
        // Windows 上目标被占用时 rename 会失败，退回覆盖写并清掉临时文件
        writeFileSync(this.file, JSON.stringify(obj), 'utf8');
        try {
          unlinkSync(tmp);
        } catch {
          /* 清不掉就算了 */
        }
      }
    } catch (err) {
      this.logger.warn(`会话保存失败：${err.message}`);
    }
  }

  /** 攒一下再落盘：存档变大后每轮都全量写太费，合并成一次 */
  saveSoon() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 500);
    this.saveTimer.unref?.();
  }

  get(key) {
    if (!this.map.has(key)) this.map.set(key, { messages: [] });
    return this.map.get(key);
  }

  append(key, message) {
    const entry = this.get(key);
    const content =
      typeof message.content === 'string'
        ? message.content.slice(0, this.maxChars)
        : message.content;
    entry.messages.push({ role: message.role, content });
    this.saveSoon();
  }

  /** 发给模型的那段：从最近往前装，装满预算为止（至少给一条） */
  history(key) {
    const all = this.get(key).messages;
    const out = [];
    let used = 0;
    for (let i = all.length - 1; i >= 0; i -= 1) {
      const m = all[i];
      const len =
        typeof m.content === 'string'
          ? m.content.length
          : JSON.stringify(m.content || '').length;
      if (out.length && used + len > this.maxContext) break;
      used += len;
      out.unshift({ role: m.role, content: m.content });
    }
    return out;
  }

  /** 全量存档，给需要翻旧账的地方用 */
  historyAll(key) {
    return this.get(key).messages.slice();
  }

  clear(key) {
    this.map.set(key, { messages: [] });
    this.save();
  }
}

export function chatKey(chat) {
  return chat.kind === 'group' ? `g:${chat.id}` : `p:${chat.id}`;
}
