/**
 * 她自己写的小功能：secToText
 * 用途：把秒数换算成“几分几秒”
 * 来源：p:10002 / 主人
 * 写入：2026-12-01T06:51:33Z
 * 状态：已核（人补了模板字符串的反引号，逻辑没动）
 */

export function secToText(sec) {
  const s = Math.round(Number(sec) || 0);
  if (s < 60) return `${s}秒`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return r ? `${h}小时${m}分${r}秒` : `${h}小时${m}分`;
  return r ? `${m}分${r}秒` : `${m}分`;
}
