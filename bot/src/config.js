import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const path = join(root, 'config.json');

function toInt(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : d;
}

/** 数值必须落在范围内，手滑写 0 / 70000 / NaN 也不至于把进程搞死 */
function clampInt(v, d, min, max) {
  const n = toInt(v, d);
  if (!Number.isFinite(n)) return d;
  return Math.min(max, Math.max(min, n));
}

function clampNum(v, d, min, max) {
  const n = Number(v);
  const fallback = Number.isFinite(Number(d)) ? Number(d) : min;
  if (!Number.isFinite(n)) return Math.min(max, Math.max(min, fallback));
  return Math.min(max, Math.max(min, n));
}

function strList(v) {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
}

function hourList(v) {
  if (!Array.isArray(v)) return [];
  const out = v
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 23)
    .map((n) => Math.trunc(n));
  return out.slice(0, 2);
}

export function loadConfig() {
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`读取 config.json 失败：${err.message}`);
  }

  const bot = raw.bot || {};
  const ds = raw.deepseek || {};

  const config = {
    root,
    bot: {
      onebotApiBase: String(bot.onebotApiBase || 'http://127.0.0.1:3000').replace(/\/+$/, ''),
      onebotAccessToken: String(bot.onebotAccessToken || ''),
      listenHost: bot.listenHost || '127.0.0.1',
      listenPort: clampInt(bot.listenPort, 8080, 1, 65535),
      eventPath: bot.eventPath || '/onebot',
      secret: String(bot.secret || ''),
      masterQQ: String(bot.masterQQ || ''),
      groupTrigger: ['at', 'prefix', 'both', 'always'].includes(bot.groupTrigger)
        ? bot.groupTrigger
        : 'at',
      replyWithAt: bot.replyWithAt === true,
      atMembers: bot.atMembers !== false,
      sense: bot.sense !== false,
      stripMarkdown: bot.stripMarkdown !== false,
      maxReplyChars: clampInt(bot.maxReplyChars, 240, 1, 4000),
      drawMaxPerHour: clampInt(bot.drawMaxPerHour, 3, 0, 30),
      // 画表情用哪家出图：pollinations（免 key）/ siliconflow / ark
      image: {
        provider: String(bot.image?.provider || 'pollinations').trim(),
        key: String(bot.image?.key || '').trim(),
        model: String(bot.image?.model || '').trim(),
      },
      cooldownMs: clampInt(bot.cooldownMs, 3500, 0, 60000),
      // 只 @ 不说话时等多久才让模型自己应一声；0 = 不应
      emptyAtWaitMs: clampInt(bot.emptyAtWaitMs, 5000, 0, 60000),
      // 0 = 不限条数
      rateLimitPerMinute: clampInt(bot.rateLimitPerMinute, 6, 0, 120),
      concurrency: clampInt(bot.concurrency, 2, 1, 8),
      allowGroups: strList(bot.allowGroups),
      denyGroups: strList(bot.denyGroups),
      allowUsers: strList(bot.allowUsers),
      prefixes: strList(bot.prefixes).length ? strList(bot.prefixes) : ['/ai', 'ds '],
      naturalReply: {
        enabled: bot.naturalReply?.enabled === true,
        chance: clampNum(bot.naturalReply?.chance, 0.2, 0, 1),
        nicknames: strList(bot.naturalReply?.nicknames),
        minChars: clampInt(bot.naturalReply?.minChars, 4, 1, 200),
      },
      autonomous: {
        enabled: bot.autonomous?.enabled === true,
        mode: String(bot.autonomous?.mode || 'model-decides'),
        tickSeconds: clampInt(bot.autonomous?.tickSeconds, 180, 30, 3600),
        contextMessages: clampInt(bot.autonomous?.contextMessages, 15, 2, 60),
        debounceSeconds: clampInt(bot.autonomous?.debounceSeconds, 8, 0, 120),
        judgeMinGapSeconds: clampInt(bot.autonomous?.judgeMinGapSeconds, 20, 0, 600),
        replyToQuestionChance: clampNum(bot.autonomous?.replyToQuestionChance, 0.7, 0, 1),
        hotChatChance: clampNum(bot.autonomous?.hotChatChance, 0.15, 0, 1),
        coldStartMinutes: clampInt(bot.autonomous?.coldStartMinutes, 25, 1, 1440),
        // 自己开的口没人接，隔多久才允许再换一个话头（默认 20 分钟）
        coldStartRetryMinutes: clampInt(bot.autonomous?.coldStartRetryMinutes, 20, 1, 1440),
        coldStartChance: clampNum(bot.autonomous?.coldStartChance, 0.3, 0, 1),
        // 0 = 不限
        minGapSeconds: clampInt(bot.autonomous?.minGapSeconds, 90, 0, 3600),
        // 刚被 @ 答过之后，这段时间内不自主补话；0 = 不限
        afterReplySeconds: clampInt(bot.autonomous?.afterReplySeconds, 45, 0, 600),
        maxPerHour: clampInt(bot.autonomous?.maxPerHour, 6, 0, 1000),
        minIdleSec: clampInt(bot.autonomous?.minIdleSec, 8, 0, 600),
        quietHours: hourList(bot.autonomous?.quietHours),
        dedupeWindow: clampInt(bot.autonomous?.dedupeWindow, 3, 0, 20),
        qualityGate: bot.autonomous?.qualityGate !== false,
        allowGroups: strList(bot.autonomous?.allowGroups),
      },
    },
    deepseek: {
      apiBase: String(ds.apiBase || 'https://api.deepseek.com').replace(/\/+$/, ''),
      apiKey: String(ds.apiKey || ''),
      model: String(ds.model || 'deepseek-flash'),
      maxTokens: clampInt(ds.maxTokens, 200, 1, 8192),
      temperature: clampNum(ds.temperature, 1, 0, 2),
      thinking: ds.thinking === true,
      timeoutMs: clampInt(ds.timeoutMs, 60000, 5000, 300000),
      systemPrompt: String(ds.systemPrompt || '你叫沈知微，小名微微，是个活人，说话简短自然，有情绪。'),
      vision: {
        enabled: ds.vision?.enabled !== false,
        maxImages: clampInt(ds.vision?.maxImages, 3, 0, 200),
        detail: ds.vision?.detail === 'high' ? 'high' : 'low',
        timeoutMs: clampInt(ds.vision?.timeoutMs, 20000, 1000, 120000),
      },
    },
    mind: {
      enabled: raw.mind?.enabled !== false,
      allowFuzzyDetail: raw.mind?.allowFuzzyDetail === true,
      indexSize: clampInt(raw.mind?.indexSize, 15, 3, 60),
      recallTopK: clampInt(raw.mind?.recallTopK, 3, 1, 20),
      recencyHalfLifeDays: clampInt(raw.mind?.recencyHalfLifeDays, 30, 1, 720),
      relationWarmth: raw.mind?.relationWarmth !== false,
      promiseLedger: raw.mind?.promiseLedger !== false,
      keepRawDays: clampInt(raw.mind?.keepRawDays, 45, 1, 3650),
      organizeAt: String(raw.mind?.organizeAt || '04:00'),
      maxNotesPerReply: clampInt(raw.mind?.maxNotesPerReply, 3, 0, 10),
      // 同一个人在别的场合留下的记忆，要不要带过来（认人互通）
      crossScope: raw.mind?.crossScope !== false,
      crossScopeLimit: clampInt(raw.mind?.crossScopeLimit, 4, 1, 10),
    },
    // 她自己写功能、自己存东西的边界：全写在这，改这里就生效（要重启）
    selfmade: {
      enabled: raw.selfmade?.enabled !== false,
      dir: String(raw.selfmade?.dir || 'src/selfmade'),
      dataDir: String(raw.selfmade?.dataDir || 'data/selfmade'),
      logFile: String(raw.selfmade?.logFile || 'logs/selfmade.jsonl'),
      allowWrite: raw.selfmade?.allowWrite !== false,
      allowOverwrite: raw.selfmade?.allowOverwrite !== false,
      allowDelete: raw.selfmade?.allowDelete === true,
      maxFileBytes: clampInt(raw.selfmade?.maxFileBytes, 200000, 1000, 5000000),
      maxFiles: clampInt(raw.selfmade?.maxFiles, 100, 1, 5000),
      // 交上来的代码要不要人核过才挂：默认要
      requireReview: raw.selfmade?.requireReview !== false,
    },
    // 她自己的文档区：能新建/追加/覆盖，删不了，每次动都记日志
    herdocs: {
      enabled: raw.herdocs?.enabled !== false,
      dir: String(raw.herdocs?.dir || 'data/docs'),
      logFile: String(raw.herdocs?.logFile || 'logs/docs.jsonl'),
      allowWrite: raw.herdocs?.allowWrite !== false,
      allowOverwrite: raw.herdocs?.allowOverwrite !== false,
      allowDelete: raw.herdocs?.allowDelete === true,
      maxFileBytes: clampInt(raw.herdocs?.maxFileBytes, 500000, 1000, 5000000),
      maxFiles: clampInt(raw.herdocs?.maxFiles, 200, 1, 5000),
      formats: Array.isArray(raw.herdocs?.formats) && raw.herdocs.formats.length
        ? raw.herdocs.formats.map((x) => String(x).replace(/^\./, '').toLowerCase()).filter(Boolean).slice(0, 12)
        : ['md', 'txt', 'csv', 'json', 'docx'],
      keepHistory: raw.herdocs?.keepHistory !== false,
    },
    // 她上网查东西走哪个接口：provider 空着就退回抓四家网页
    search: {
      provider: String(raw.search?.provider || '').toLowerCase(),
      key: String(raw.search?.key || '').trim(),
      count: clampInt(raw.search?.count, 8, 1, 20),
      timeoutMs: clampInt(raw.search?.timeoutMs, 15000, 1000, 60000),
    },
    // 她的相册：能存图、能列、能再发出去
    herpics: {
      enabled: raw.herpics?.enabled !== false,
      dir: String(raw.herpics?.dir || 'data/pics'),
      logFile: String(raw.herpics?.logFile || 'logs/pics.jsonl'),
      maxBytes: clampInt(raw.herpics?.maxBytes, 12582912, 1024, 52428800),
      maxFiles: clampInt(raw.herpics?.maxFiles, 500, 1, 20000),
    },
    hervoice: {
      enabled: raw.hervoice?.enabled !== false,
      provider: String(raw.hervoice?.provider || 'sapi'),
      appId: String(raw.hervoice?.appId || ''),
      accessToken: String(raw.hervoice?.accessToken || ''),
      apiKey: String(raw.hervoice?.apiKey || ''),
      resourceId: String(raw.hervoice?.resourceId || 'seed-tts-2.0'),
      speaker: String(raw.hervoice?.speaker || 'zh_female_vv_uranus_bigtts'),
      fallback: raw.hervoice?.fallback !== false,
      dir: String(raw.hervoice?.dir || 'data/voice'),
      voiceMatch: String(raw.hervoice?.voiceMatch || 'Huihui'),
      rate: clampInt(raw.hervoice?.rate, 0, -10, 10),
      maxChars: clampInt(raw.hervoice?.maxChars, 120, 10, 600),
      timeoutMs: clampInt(raw.hervoice?.timeoutMs, 20000, 5000, 60000),
      keepFiles: clampInt(raw.hervoice?.keepFiles, 40, 5, 500),
    },
    asr: {
      enabled: raw.asr?.enabled !== false,
      appId: String(raw.asr?.appId || raw.hervoice?.appId || ''),
      accessToken: String(raw.asr?.accessToken || raw.hervoice?.accessToken || ''),
      resourceId: String(raw.asr?.resourceId || 'volc.seedasr.auc'),
      timeoutMs: clampInt(raw.asr?.timeoutMs, 20000, 5000, 60000),
      pollTimes: clampInt(raw.asr?.pollTimes, 8, 2, 20),
      maxChars: clampInt(raw.asr?.maxChars, 200, 20, 2000),
      inPrivate: raw.asr?.inPrivate !== false,
      inGroups: raw.asr?.inGroups !== false,
    },
  };

  if (!config.deepseek.apiKey) throw new Error('config.json 里没填 deepseek.apiKey');
  return config;
}

export function maskKey(key) {
  if (!key) return '未配置';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}
