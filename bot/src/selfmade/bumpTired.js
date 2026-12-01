/**
 * 她自己写的小功能：bumpTired
 * 用途：说一次“累”就记一次，按天计数，能读出来
 * 来源：p:10002 / 主人
 * 状态：已核（原稿截断、少了 todayKey/loadAll，模板字符串被吞；人补齐并把模板串改成 + 拼，逻辑照她的）
 */

import { readText, overwriteText } from '../selfFs.js';

const FILE = 'tired.json';

function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function loadAll() {
  const raw = readText(FILE);
  if (!raw) return {};
  try {
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

export function bumpTired() {
  const all = loadAll();
  const k = todayKey();
  all[k] = (all[k] || 0) + 1;
  overwriteText(FILE, JSON.stringify(all));
  return all[k];
}

export function readTired() {
  const all = loadAll();
  return all[todayKey()] || 0;
}

export function tiredReport() {
  const n = readTired();
  return n ? '今天记了 ' + n + ' 次累' : '今天还没记过';
}
