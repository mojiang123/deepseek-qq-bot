// 守护：每 45 秒探一次 8080 / 5099。连续两次探不到才动手，
// 清掉真正占端口的进程后按原参数拉起。宁可不救，也不误杀健康进程。
const net = require('net');
const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');

const ROOT = 'D:\\QQBot';
const NODE = path.join(ROOT, 'snowluma', 'app', 'node.exe');
const LOG = path.join(ROOT, 'guard.log');
const LOCK = path.join(ROOT, 'guard.pid');

const TICK_MS = 45 * 1000;
const PROBE_TIMEOUT = 4000;
const FAILS_TO_ACT = 2;

function log(msg) {
  const t = new Date().toLocaleString('zh-CN', { hour12: false });
  try {
    fs.appendFileSync(LOG, `[${t}] ${msg}\n`);
  } catch {}
}

// 只允许一个守护：PID 文件里的号还活着，且确实是本脚本，才让位。
// （只看 kill(pid,0) 会被 PID 复用坑到：重启后别人的进程占了这个号，守护直接退出不干活）
function commandLineOf(pid) {
  try {
    const out = execSync(
      `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine"`,
      { windowsHide: true, timeout: 8000 },
    )
      .toString()
      .trim();
    return out;
  } catch {
    return '';
  }
}

(function singleInstance() {
  try {
    const pid = parseInt(fs.readFileSync(LOCK, 'utf8'), 10);
    if (pid && pid !== process.pid && alive(pid)) {
      const cmd = commandLineOf(pid);
      if (cmd && cmd.includes('guard.cjs')) {
        log(`已有守护在跑（pid ${pid}），本次退出`);
        process.exit(0);
      }
      log(`PID 文件里的 ${pid} 不是守护（${cmd || '读不到命令行'}），接管`);
    }
  } catch {}
  fs.writeFileSync(LOCK, String(process.pid));
})();

/** 谁在监听这个端口 */
function pidsOnPort(port) {
  try {
    const out = execSync('netstat -ano', { windowsHide: true }).toString();
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes('LISTENING')) continue;
      if (!new RegExp(`:${port}\\s`).test(line)) continue;
      const cols = line.trim().split(/\s+/);
      const pid = cols[cols.length - 1];
      if (pid && pid !== '0') pids.add(Number(pid));
    }
    return [...pids];
  } catch {
    return [];
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 只杀对得上的那个：端口被别的程序占了就别乱动，宁可报警 */
function killPort(port, expect) {
  for (const pid of pidsOnPort(port)) {
    if (!alive(pid)) continue;
    const cmd = commandLineOf(pid);
    if (expect && !cmd.includes(expect)) {
      log(`端口 ${port} 被 pid ${pid} 占着，但命令行不是 ${expect}，不动手：${cmd.slice(0, 120)}`);
      continue;
    }
    try {
      process.kill(pid);
      log(`清理占用 ${port} 的进程 ${pid}（${cmd.slice(0, 80) || '命令行未知'}）`);
    } catch (err) {
      log(`清理 ${pid} 失败：${err.message}`);
    }
  }
}

function probe(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    s.setTimeout(PROBE_TIMEOUT);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('timeout', () => { s.destroy(); resolve(false); });
    s.once('error', () => { s.destroy(); resolve(false); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function launch(which, args, cwd, logFile) {
  try {
    const out = fs.openSync(logFile, 'a');
    const p = spawn(NODE, args, {
      cwd,
      detached: true,
      stdio: ['ignore', out, out],
      windowsHide: true,
      env: { ...process.env, PATH: path.join(ROOT, 'snowluma', 'app') + ';' + (process.env.PATH || '') },
    });
    p.unref();
    try {
      fs.closeSync(out);
    } catch {}
    return true;
  } catch (err) {
    log(`拉起 ${which} 失败：${err.message}`);
    return false;
  }
}

const fails = { snow: 0, bot: 0 };
let acting = false;

async function tick() {
  if (acting) return;
  try {
    if (await probe(5099)) fails.snow = 0;
    else fails.snow += 1;

    if (await probe(8080)) fails.bot = 0;
    else fails.bot += 1;

    if (fails.snow < FAILS_TO_ACT && fails.bot < FAILS_TO_ACT) return;

    acting = true;
    if (fails.snow >= FAILS_TO_ACT) {
      log(`SnowLuma 连续 ${fails.snow} 次探不到，正在拉起`);
      killPort(5099, 'index.mjs');
      await sleep(3000);
      launch('snow', ['index.mjs'], path.join(ROOT, 'snowluma', 'app'), path.join(ROOT, 'snowluma', 'run.log'));
      await sleep(12000);
      fails.snow = (await probe(5099)) ? 0 : fails.snow;
    }
    if (fails.bot >= FAILS_TO_ACT) {
      log(`机器人连续 ${fails.bot} 次探不到，正在拉起`);
      killPort(8080, 'bot.js');
      await sleep(3000);
      launch('bot', ['src\\bot.js'], path.join(ROOT, 'bot'), path.join(ROOT, 'bot', 'logs', 'run.log'));
      await sleep(9000);
      fails.bot = (await probe(8080)) ? 0 : fails.bot;
    }
    acting = false;
  } catch (err) {
    log(`巡检出错：${err.message}`);
    acting = false;
  }
}

tick();
setInterval(tick, TICK_MS);

process.on('uncaughtException', (err) => log(`守护异常：${err.message}`));
process.on('unhandledRejection', (err) => log(`守护异常：${err?.message || err}`));
