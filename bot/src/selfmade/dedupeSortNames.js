/**
 * 她自己写的小功能：dedupeSortNames
 * 用途：一串名字去重后按字数从短到长排（同字数按原顺序）
 * 来源：p:10002 / 主人
 * 写入：2026-12-01T07:02:12.535Z
 * 状态：已核（人把尾巴上那句白话剪了，逻辑没动）
 */

export function dedupeSortNames(input) {
  const raw = String(input ?? '').split(/[,，、\s]+/);
  const seen = new Set();
  const list = [];
  for (const item of raw) {
    const name = item.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    list.push(name);
  }
  return list.sort((a, b) => [...a].length - [...b].length);
}
