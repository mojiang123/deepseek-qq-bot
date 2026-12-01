/**
 * 她自己写的小功能：touchSeen
 * 用途：记下“什么时候见过这个名字”，下次回来算隔了多少秒
 * 来源：p:10002 / 主人
 * 状态：已核（原稿漏了 import、FILE、load，人补齐；逻辑照她的）
 */

import { readText, overwriteText } from '../selfFs.js';

const FILE = 'seen.json';

function load() {
  const raw = readText(FILE);
  if (!raw) return {};
  try {
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

export function touchSeen(name) {
  const all = load();
  const prev = all[name] || 0;
  all[name] = Date.now();
  overwriteText(FILE, JSON.stringify(all));
  return prev ? Math.round((all[name] - prev) / 1000) : -1;
}

export function gapSeen(name) {
  const prev = load()[name] || 0;
  return prev ? Math.round((Date.now() - prev) / 1000) : -1;
}
