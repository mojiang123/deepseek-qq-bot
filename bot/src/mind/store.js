import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const GENESIS = 'GENESIS';

function pad(n) {
  return String(n).padStart(2, '0');
}

export function formatDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatStamp(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const oh = pad(Math.floor(Math.abs(off) / 60));
  const om = pad(Math.abs(off) % 60);
  return `${formatDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${oh}:${om}`;
}

function payloadOf(rec) {
  return [rec.t, rec.k, rec.who ?? '', rec.txt].join('|');
}

/**
 * 按天存放的原始流水（只追加、带哈希链签名、可封盘）。
 * raw/YYYY-MM-DD.jsonl      真相，永不改
 * raw/YYYY-MM-DD.seal.json  封盘校验（条数、首尾签名、整份哈希）
 */
export class MindStore {
  constructor({ root, logger = null }) {
    this.root = root;
    this.rawDir = join(root, 'raw');
    this.dailyDir = join(root, 'daily');
    for (const d of [
      root,
      this.rawDir,
      this.dailyDir,
      join(root, 'index'),
      join(root, 'archive'),
      join(root, 'export'),
    ]) {
      if (!existsSync(d)) mkdirSync(d, { recursive: true });
    }

    this.keyPath = join(root, 'mind.hmac.key');
    if (!existsSync(this.keyPath)) {
      writeFileSync(this.keyPath, randomBytes(32).toString('hex'), 'ascii');
    }
    this.key = readFileSync(this.keyPath, 'utf8').trim();
    if (!this.key) throw new Error(`签名密钥为空：${this.keyPath}`);
    this.logger = logger;
  }

  rawPath(date) {
    return join(this.rawDir, `${date}.jsonl`);
  }

  sealPath(date) {
    return join(this.rawDir, `${date}.seal.json`);
  }

  hmac(text) {
    return createHmac('sha256', this.key).update(text).digest('hex');
  }

  sign(prev, rec) {
    return this.hmac(`${prev}|${payloadOf(rec)}`);
  }

  isSealed(date) {
    return existsSync(this.sealPath(date));
  }

  /** 读某天的全部行；无法解析的行标记为 __bad 而不是丢弃 */
  read(date) {
    const p = this.rawPath(date);
    if (!existsSync(p)) return [];
    return readFileSync(p, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { __bad: line };
        }
      });
  }

  lastSig(date) {
    const rows = this.read(date);
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const r = rows[i];
      if (r && !r.__bad && r.sig) return r.sig;
    }
    return GENESIS;
  }

  /** 上次断电可能把最后一行写了一半，续写前先补个换行，别把新记录粘成一坨 */
  ensureTrailingNewline(p) {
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

  /** 追加一条：k = event | person | promise | mood | lore */
  append(rec, date = formatDate()) {
    if (this.isSealed(date)) {
      throw new Error(`${date} 已封盘，不能再写入`);
    }
    const prev = this.lastSig(date);
    const row = {
      t: formatStamp(),
      k: String(rec.k || 'event'),
      who: String(rec.who || ''),
      txt: String(rec.txt || ''),
      scope: String(rec.scope || ''),
      prev,
      sig: '',
    };
    row.sig = this.sign(prev, row);
    const p = this.rawPath(date);
    this.ensureTrailingNewline(p);
    appendFileSync(p, `${JSON.stringify(row)}\n`, 'utf8');
    return row;
  }

  /** 校验：逐行签名 + prev 链 + 封盘哈希 */
  verify(date) {
    const rows = this.read(date);
    const out = { date, count: rows.length, ok: true, badAt: null, reason: '' };

    let prev = GENESIS;
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      if (!r || r.__bad) {
        out.ok = false;
        out.badAt = i + 1;
        out.reason = '这一行不是合法 JSON（被手工改坏了）';
        break;
      }
      if (r.prev !== prev) {
        out.ok = false;
        out.badAt = i + 1;
        out.reason = 'prev 链断了（前面的行被删掉或被替换）';
        break;
      }
      if (this.sign(prev, r) !== r.sig) {
        out.ok = false;
        out.badAt = i + 1;
        out.reason = '签名对不上（这一行的内容被改过）';
        break;
      }
      prev = r.sig;
    }

    const sp = this.sealPath(date);
    if (out.ok && existsSync(sp)) {
      const seal = JSON.parse(readFileSync(sp, 'utf8'));
      const body = {
        date: seal.date,
        count: seal.count,
        firstSig: seal.firstSig,
        lastSig: seal.lastSig,
        fileSha256: seal.fileSha256,
        sealedAt: seal.sealedAt,
      };
      if (this.hmac(JSON.stringify(body)) !== seal.sig) {
        out.ok = false;
        out.reason = '封盘记录本身被改过';
      } else if (seal.count !== rows.length) {
        out.ok = false;
        out.reason = `条数变了：封盘时 ${seal.count} 条，现在 ${rows.length} 条`;
      } else {
        const fileHash = createHash('sha256')
          .update(readFileSync(this.rawPath(date)))
          .digest('hex');
        if (fileHash !== seal.fileSha256) {
          out.ok = false;
          out.reason = '整份文件的哈希和封盘时不一致（被整体替换过）';
        }
      }
    }

    return out;
  }

  /** 封盘：校验通过后写 seal，并把文件设为只读 */
  seal(date = formatDate()) {
    const v = this.verify(date);
    if (!v.ok) {
      throw new Error(
        `封盘失败：${date} 校验不过 —— ${v.reason}${v.badAt ? `（第 ${v.badAt} 行）` : ''}`,
      );
    }
    const rows = this.read(date);
    const fileSha256 = createHash('sha256')
      .update(readFileSync(this.rawPath(date)))
      .digest('hex');

    const body = {
      date,
      count: rows.length,
      firstSig: rows.length ? rows[0].sig : GENESIS,
      lastSig: rows.length ? rows[rows.length - 1].sig : GENESIS,
      fileSha256,
      sealedAt: formatStamp(),
    };
    const seal = { ...body, sig: this.hmac(JSON.stringify(body)) };

    writeFileSync(this.sealPath(date), JSON.stringify(seal), 'utf8');
    try {
      execSync(`attrib +R "${this.rawPath(date)}"`, { stdio: 'ignore' });
    } catch {
      // 设只读失败不影响功能
    }
    this.logger?.info?.(`已封盘 ${date}：${seal.count} 条`);
    return seal;
  }

  /** 所有已有日期（升序） */
  list() {
    if (!existsSync(this.rawDir)) return [];
    return readdirSync(this.rawDir)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => f.slice(0, -6))
      .sort();
  }

  /** 全量校验，返回坏掉的日期 */
  verifyAll() {
    return this.list().map((d) => this.verify(d)).filter((r) => !r.ok);
  }
}
