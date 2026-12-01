import { loadConfig, maskKey } from './config.js';
import { createLogger } from './logger.js';
import { SessionStore } from './sessions.js';
import { OneBotClient } from './onebot.js';
import { DeepSeekClient } from './deepseek.js';
import { MessageHandler } from './handler.js';
import { MindEngine } from './mind/mind.js';
import { AutonomousEngine } from './mind/autonomous.js';
import { AlarmBook, parseScope } from './mind/alarms.js';
import { Archiver } from './mind/archiver.js';
import { formatDate } from './mind/store.js';
import { join } from 'node:path';
import { setSearchApi } from './tools.js';
import { setPictureCfg, setVoiceCfg } from './tools.js';
import { setAsrCfg } from './asr.js';
import { pictureBoundary } from './herpics.js';
import { writeDossier } from './mind/dossier.js';
import { startEventServer } from './server.js';
import { listPending, listEnabled } from './selfcode.js';
import { boundary } from './selfFs.js';
import { boundary as docBoundary } from './herdocs.js';

const config = loadConfig();
const logger = createLogger();
const startedAt = Date.now();

logger.info('');
logger.info('============================================================');
logger.info('   DeepSeek  ×  QQ 机器人        OneBot v11');
logger.info('============================================================');
logger.info('');

const sessions = new SessionStore({ root: config.root, logger });
const mind = new MindEngine({ root: config.root, config, logger });
// 人档：把 data/mind/people/<qq>/profile.json 钉进记忆索引（不会被日常清理）
if (config.mind.enabled) {
  const synced = mind.syncPeopleProfile(config.bot.masterQQ);
  if (synced) logger.info(`人档已同步：${synced} 条（master=${config.bot.masterQQ}）`);
}
const onebot = new OneBotClient({
  base: config.bot.onebotApiBase,
  token: config.bot.onebotAccessToken,
  logger,
});
const llm = new DeepSeekClient({
  apiBase: config.deepseek.apiBase,
  apiKey: config.deepseek.apiKey,
  model: config.deepseek.model,
  maxTokens: config.deepseek.maxTokens,
  temperature: config.deepseek.temperature,
  thinking: config.deepseek.thinking,
  timeoutMs: config.deepseek.timeoutMs,
  logger,
});
const handler = new MessageHandler({ config, logger, llm, sessions, mind, onebot, startedAt });
const autonomous = new AutonomousEngine({ config, llm, mind, onebot, logger, handler });
handler.reader = autonomous;

// 她答应过的闹钟：存盘、到点自己开口
const alarms = new AlarmBook({
  root: config.root,
  logger,
  onFire: async (item) => {
    const chat = parseScope(item.scope);
    if (!chat) {
      logger.warn(`[闹钟] 认不出这个会话：${item.scope}`);
      return;
    }
    await onebot.send(chat, { text: item.text });
    handler.recordSay(chat, { sender: { nickname: '闹钟' }, userId: 'self' }, item.text);
    logger.info(`[闹钟] 到点，对 ${item.scope} 说：${item.text}`);
  },
});
handler.alarms = alarms;
// 归档抽取：她说完话之后自己补记，不占正文 token
handler.archiver = new Archiver({ llm, mind, logger });

logger.info(`模型：${config.deepseek.model} | thinking=${config.deepseek.thinking ? 'on' : 'off'} | key=${maskKey(config.deepseek.apiKey)}`);
logger.info(
  `协议端：${config.bot.onebotApiBase} | 触发方式：群聊 ${config.bot.groupTrigger} | 前缀 ${config.bot.prefixes.join(' ')}`,
);
logger.info(`数据目录：${config.root}\\data`);
logger.info(
  `记忆：${config.mind.enabled ? '开' : '关'} | 索引 ${config.mind.indexSize} 条 | 关系温度 ${config.mind.relationWarmth ? '开' : '关'} | 每日 ${config.mind.organizeAt} 整理`,
);
logger.info('归档抽取：开（每次说完话 12 秒后自己补记，同群一分钟最多一次）');
logger.info(`闹钟：开（手里 ${alarms.pending().length} 个还没响）`);
logger.info(`图片识别：${config.deepseek.vision.enabled ? '开' : '关'}（${Number(config.deepseek.vision.maxImages) > 0 ? `最多 ${config.deepseek.vision.maxImages} 张` : '张数不限'}）`);
setSearchApi(config.search);
setPictureCfg(config.herpics);
setVoiceCfg(config.hervoice);
logger.info(`语音：${config.hervoice.enabled ? '开' : '关'}｜${config.hervoice.provider === 'volc' && config.hervoice.accessToken ? `火山豆包 ${config.hervoice.speaker}` : `系统 SAPI ${config.hervoice.voiceMatch}`}｜一次最多 ${config.hervoice.maxChars} 字`);
setAsrCfg(config.asr);
logger.info(`听懂语音：${config.asr.enabled ? '开' : '关'}｜${config.asr.accessToken ? `火山 ${config.asr.resourceId}` : '没配凭证'}｜私聊 ${config.asr.inPrivate ? '开' : '关'} / 群 ${config.asr.inGroups ? '开' : '关'}`);
const picBox = pictureBoundary(config.herpics);
logger.info(
  `相册：${picBox.enabled ? '开' : '关'}｜收图上限 ${(picBox.maxBytes / 1024 / 1024).toFixed(0)}MB / ${picBox.maxFiles} 张｜已存 ${picBox.count} 张｜${picBox.path}`,
);
logger.info(
  `搜索：${
    config.search.provider && config.search.key
      ? `${config.search.provider} 接口（一次最多 ${config.search.count} 条）`
      : '接口没配，退回抓必应/百度/360/搜狗'
  }`,
);
if (!config.bot.secret) {
  logger.warn(
    '事件接口没设密钥（只绑 127.0.0.1）。要开鉴权：bot.secret 和 SnowLuma 事件上报的 accessToken 必须同时填，只填一边会导致全部 401、机器人收不到消息。',
  );
}

startEventServer({
  host: config.bot.listenHost,
  port: config.bot.listenPort,
  path: config.bot.eventPath,
  secret: config.bot.secret,
  logger,
  onEvent: (raw) => handler.onEvent(raw),
});

// 连上协议端就报一下，连不上只警告，不影响继续跑
(async () => {
  try {
    const info = await onebot.loginInfo();
    handler.selfId = String(info.user_id);
    logger.info(`协议端已连接，机器人 QQ：${info.user_id}（${info.nickname}）`);
  } catch (err) {
    logger.warn(`连不上协议端 ${config.bot.onebotApiBase}（${err.message}），确认 SnowLuma 已启动、账号已注入`);
  }

  if (config.bot.naturalReply.enabled) {
    logger.info(`自然接话：开（概率 ${config.bot.naturalReply.chance}）`);
  } else {
    logger.info('自然接话：未开启');
  }
  autonomous.start();
  alarms.start();
  const pendingSelf = listPending();
  const enabledSelf = listEnabled();
  logger.info(
    `自写功能：已挂 ${enabledSelf.length} 个` +
      (enabledSelf.length ? `（${enabledSelf.map((x) => `self_${x.name}`).join('、')}）` : '') +
      `｜待核 ${pendingSelf.length} 个`,
  );
  const sb = boundary();
  logger.info(
    `自写落盘：${sb.enabled ? '开' : '关'}｜写 ${sb.allowWrite ? '开' : '关'}｜覆盖 ${sb.allowOverwrite ? '开' : '关'}｜删 ${sb.allowDelete ? '开' : '关'}` +
      `｜上限 ${sb.maxFiles} 个 / ${Math.round(sb.maxFileBytes / 1000)}KB｜已存 ${sb.usedFiles} 个｜${sb.dataDir}`,
  );
  const db0 = docBoundary();
  logger.info(
    `文档区：${db0.enabled ? '开' : '关'}｜写 ${db0.allowWrite ? '开' : '关'}｜覆盖 ${db0.allowOverwrite ? '开' : '关'}｜删 ${db0.allowDelete ? '开' : '关'}` +
      `｜格式 ${db0.formats.join('/')}｜上限 ${db0.maxFiles} 个 / ${Math.round(db0.maxFileBytes / 1000)}KB｜已存 ${db0.usedFiles} 个｜${db0.dir}`,
  );
})();

process.on('unhandledRejection', (err) => logger.error('未处理的 Promise 异常', err));
process.on('uncaughtException', (err) => logger.error('未捕获异常', err));

// 每天到点整理记忆，并把前一天的流水封盘（只追加、能校验）
let lastOrganizedDay = '';
setInterval(() => {
  if (!config.mind.enabled) return;
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes(),
  ).padStart(2, '0')}`;
  const today = formatDate(now);
  if (hhmm >= config.mind.organizeAt && lastOrganizedDay !== today) {
    lastOrganizedDay = today;
    try {
      const result = mind.organize(today);
      const yesterday = formatDate(new Date(now.getTime() - 86400000));
      const sealed = mind.sealDay(yesterday);
      // 顺手把记忆按人、按群导出一份看得懂的档案
      writeDossier({ root: join(config.root, 'data', 'mind'), state: mind.state, logger });
      logger.info(
        `记忆整理完成：移出 ${result.removed} 条过老记忆，${yesterday} ${sealed ? '已封盘' : '无数据或已封'}`,
      );
    } catch (err) {
      logger.warn(`记忆整理失败：${err.message}`);
    }
  }
}, 10 * 60 * 1000);

for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  process.on(sig, () => {
    logger.info(`收到退出信号 ${sig}，正在关闭 ...`);
    sessions.save();
    process.exit(0);
  });
}

// 无论是被谁弄死的，都在日志里留一句，方便下次追“静默消失”
let exiting = false;
process.on('exit', (code) => {
  if (exiting) return;
  exiting = true;
  try {
    logger.warn(`进程退出 code=${code} pid=${process.pid} 运行 ${Math.round(process.uptime())}s`);
  } catch {
    /* 日志都写不了就算了 */
  }
});
