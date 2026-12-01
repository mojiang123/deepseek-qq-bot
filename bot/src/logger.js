/** 极简日志：带时间戳 + 级别，输出到 stdout / stderr（由启动脚本重定向到文件） */
function ts() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(
    d.getMinutes(),
  )}:${p(d.getSeconds())}`;
}

function fmt(args) {
  return args
    .map((a) => {
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');
}

export function createLogger() {
  return {
    info: (...args) => console.log(`[${ts()}] INFO  ${fmt(args)}`),
    warn: (...args) => console.log(`[${ts()}] WARN  ${fmt(args)}`),
    error: (...args) => console.error(`[${ts()}] ERROR ${fmt(args)}`),
    debug: (...args) => {
      if (process.env.QQBOT_DEBUG === '1') console.log(`[${ts()}] DEBUG ${fmt(args)}`);
    },
  };
}
