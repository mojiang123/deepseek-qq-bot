/**
 * 她自己的眼睛：天气、搜索、新闻、行情、汇率、网页、算数、自己的文件。
 * 全部免 key、直连公开接口，不依赖任何第三方 SDK。
 * 返回的都是"她看见的一句话"，不是给用户看的接口报文。
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listEnabled, listExports, runSelfCode } from './selfcode.js';
import { writeDoc, readDoc, listDocs, pathOf } from './herdocs.js';
import { savePicture, listPictures, readPicture } from './herpics.js';
import { synthesize, sing } from './hervoice.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(HERE, '..', '..');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const MAX_FETCH_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;

/** 本机/内网/云元数据地址一律不碰；域名不在这里判（DNS 层的事另说） */
function isPrivateHost(hostname) {
  const h = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h.includes(':')) {
    return (
      h === '::1' ||
      h === '::' ||
      h.startsWith('fe80') ||
      h.startsWith('fc') ||
      h.startsWith('fd') ||
      h.startsWith('::ffff:127.')
    );
  }
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(h)) return false; // 域名放行
  const [a, b] = h.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || // 运营商 NAT / Tailscale
    a >= 224
  );
}

function assertPublicUrl(u) {
  const parsed = new URL(String(u));
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('只看得懂 http/https');
  if (isPrivateHost(parsed.hostname)) throw new Error('这是本机或内网地址，我不看');
  return parsed;
}

async function fetchText(url, { timeoutMs = 12000, headers = {}, charset = '', validate = null } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let cur = String(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (validate) validate(cur);
      const res = await fetch(cur, {
        headers: {
          'User-Agent': UA,
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          ...headers,
        },
        signal: controller.signal,
        redirect: 'manual', // 自己跟跳转，每一跳都要过 validate，别被重定向带进内网
      });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        cur = new URL(loc, cur).toString();
        try {
          await res.body?.cancel();
        } catch {}
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!res.body) return '';
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_FETCH_BYTES) {
          try {
            await reader.cancel();
          } catch {}
          throw new Error('这个页面太大了，我不看');
        }
        chunks.push(Buffer.from(value));
      }
      const buf = Buffer.concat(chunks);
      if (charset) {
        try {
          return new TextDecoder(charset).decode(buf);
        } catch {}
      }
      return new TextDecoder('utf-8').decode(buf);
    }
    throw new Error('转跳太多层了');
  } finally {
    clearTimeout(timer);
  }
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&ensp;/g, ' ')
    .replace(/&emsp;/g, ' ')
    .replace(/&middot;/g, '·')
    .replace(/&mdash;/g, '—')
    .replace(/&hellip;/g, '…')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&times;/g, '×')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** 天气代码转人话，wttr 的天气描述是英文的，得自己换 */
const WEATHER_ZH = {
  113: '晴', 116: '多云', 119: '阴', 122: '阴',
  143: '雾', 248: '雾', 260: '雾',
  176: '阵雨', 263: '小阵雨', 266: '小雨', 293: '小雨', 296: '小雨', 353: '小阵雨',
  299: '中雨', 302: '中雨', 305: '大雨', 308: '大雨', 356: '中阵雨', 359: '暴雨',
  311: '小冻雨', 314: '冻雨', 317: '小雨夹雪', 320: '雨夹雪', 362: '雨夹雪', 365: '雨夹雪',
  179: '小雪', 323: '小雪', 326: '小雪', 374: '小冰粒',
  182: '雨夹雪', 185: '冻雨', 281: '冻雨', 284: '冻雨',
  227: '吹雪', 230: '暴雪', 329: '中雪', 332: '中雪', 335: '大雪', 338: '大雪', 368: '大雪', 371: '大雪', 377: '中雪',
  200: '雷暴', 386: '雷阵雨', 389: '强雷阵雨', 392: '雷雪', 395: '雷雪',
  350: '冰粒',
};

function weatherZh(code) {
  const c = Number(code);
  if (!c) return '';
  if (WEATHER_ZH[c]) return WEATHER_ZH[c];
  if (c >= 386) return '雷雨';
  if (c >= 296) return '有雨';
  if (c >= 176) return '有雨';
  if (c >= 113) return '多云';
  return '';
}

function stripTags(html) {
  let text = decodeEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .replace(/阅读更多/g, '')
    .trim();
  // 高亮标签拆开中文词之后会留下空格，中文之间不该有空格
  for (let i = 0; i < 4; i += 1) {
    text = text.replace(/[\u4e00-\u9fa5（）“”《》、，。！？：；]\s+[\u4e00-\u9fa5（）“”《》、，。！？：；]/g, (m) =>
      m.replace(/\s+/g, ''),
    );
  }
  return text.replace(/\s+/g, ' ').trim();
}

/** 天气：wttr.in，当前 + 三天，中文描述 */
async function lookWeather({ city }) {
  const name = String(city || '').trim() || '上海';
  const raw = await fetchText(`https://wttr.in/${encodeURIComponent(name)}?format=j1&lang=zh`);
  const json = JSON.parse(raw);
  const cur = (json.current_condition || [])[0] || {};
  const desc = weatherZh(cur.weatherCode);
  const wind = cur.winddir16Point || '';
  const lines = [];
  lines.push(
    `${name}现在 ${cur.temp_C ?? '?'}°C，${desc}，体感 ${cur.FeelsLikeC ?? '?'}°C，湿度 ${cur.humidity ?? '?'}%，${wind}风 ${cur.windspeedKmph ?? '?'}km/h`,
  );
  for (const day of (json.weather || []).slice(0, 3)) {
    const d = day.date || '';
    const mid = weatherZh(day.hourly?.[4]?.weatherCode);
    lines.push(`${d} ${day.mintempC ?? '?'}~${day.maxtempC ?? '?'}°C${mid ? ' ' + mid : ''}`);
  }
  return lines.join('\n');
}

/** 搜索噪声：这些不是搜索结果，是各家页面上的自家话术、“相关问题”卡片 */
const SEARCH_NOISE = /^(上一条|大家还在搜|百度一下|相关搜索|搜索$|最新相关信息|你觉得满意|登录|注册|首页|更多$)|百度图片$|百度视频$|- 百度图片|图片大全$|具体做了什么|为什么要针对|有什么后续影响/;

/** 标题归一化后判断是不是同一条，避免四个源把一句话念四遍 */
function titleKey(t) {
  return String(t || '').replace(/[\s\W_{}]+/g, '');
}

function sameStory(a, b) {
  const x = titleKey(a);
  const y = titleKey(b);
  if (!x || !y) return true;
  if (x === y) return true;
  const short = x.length <= y.length ? x : y;
  const long = x.length <= y.length ? y : x;
  // 短的被长的整段包含，且长度差不太悬殊，才当同一件事
  if (long.includes(short) && short.length / long.length >= 0.55) return true;
  if (Math.min(x.length, y.length) < 10) return false; // 标题太短，字面重合不可信
  const grams = (s) => {
    const set = new Set();
    for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
    return set;
  };
  const A = grams(x);
  const B = grams(y);
  let inter = 0;
  for (const g of A) if (B.has(g)) inter += 1;
  const union = A.size + B.size - inter;
  return union > 0 && inter / union > 0.72;
}

/** 各家引擎只负责把标题交出来，解析坏了就抛，让上层换下一家 */
async function searchTitles(kind, words) {
  const enc = encodeURIComponent(words);
  if (kind === 'bing') {
    const html = await fetchText(`https://cn.bing.com/search?q=${enc}&form=ANSPH1&pc=EdgeStart`, {
      headers: {
        Referer: 'https://cn.bing.com/',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    return html
      .split(/<li class="b_algo/)
      .slice(1, 11)
      .map((b) => {
        const h2 = /<h2[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/.exec(b);
        const title = h2 ? stripTags(h2[1]) : '';
        // 摘要就藏在结果块里的 b_lineclamp 段落，有就带上，没有就算了
        const p =
          /<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(b) ||
          /<p[^>]*>([\s\S]*?)<\/p>/.exec(b);
        const snippet = p ? stripTags(p[1]) : '';
        return { title, snippet };
      })
      .filter((r) => r.title);
  }
  if (kind === 'baidu') {
    const html = await fetchText(`https://www.baidu.com/s?wd=${enc}&ie=utf-8`, {
      headers: {
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        Referer: 'https://www.baidu.com/',
        Cookie:
          'BAIDUID=0F1A2B3C4D5E6F7A8B9C0D1E2F3A4B5C:FG=1; BIDUPSID=0F1A2B3C4D5E6F7A8B9C0D1E2F3A4B5C; PSTM=1700000000',
        'Upgrade-Insecure-Requests': '1',
      },
    });
    if (/百度安全验证|请输入验证码/.test(html)) throw new Error('百度要验证码');
    // 只收真正结果块里的 h3；页面顶上的“相关问题”卡片不算搜索结果
    const out = [];
    for (const block of html.split(/class="result[^"]*c-container/).slice(1, 11)) {
      const h3 = /<h3[^>]*>([\s\S]*?)<\/h3>/.exec(block);
      if (h3) out.push(stripTags(h3[1]));
    }
    if (out.length >= 2) return out.map((t) => ({ title: t, snippet: '' }));
    // 结构变了就退回整页 h3，交给上层按关键词过滤
    const any = [];
    const re = /<h3[^>]*>([\s\S]*?)<\/h3>/g;
    let m;
    while ((m = re.exec(html)) !== null && any.length < 10) any.push(stripTags(m[1]));
    return any.map((t) => ({ title: t, snippet: '' }));
  }
  if (kind === '360') {
    const html = await fetchText(`https://www.so.com/s?q=${enc}`, { headers: { Referer: 'https://www.so.com/' } });
    const out = [];
    const re = /<h3[^>]*class="res-title[^"]*"[^>]*>([\s\S]*?)<\/h3>/g;
    let m;
    while ((m = re.exec(html)) !== null && out.length < 8) out.push(stripTags(m[1]));
    return out.map((t) => ({ title: t, snippet: '' }));
  }
  if (kind === 'sogou') {
    const html = await fetchText(`https://www.sogou.com/web?query=${enc}`, {
      headers: { Referer: 'https://www.sogou.com/' },
    });
    const out = [];
    const re = /<h3[^>]*>([\s\S]*?)<\/h3>/g;
    let m;
    while ((m = re.exec(html)) !== null && out.length < 8) out.push(stripTags(m[1]));
    return out.map((t) => ({ title: t, snippet: '' }));
  }
  return [];
}

/**
 * 正规搜索接口：配了 provider + key 就走它，没配就退回下面抓四家网页的老办法。
 * bocha（博查，国内中文）/ tavily（国际，带摘要）/ serper（Google 结果）
 */
let SEARCH_API = { provider: '', key: '', count: 8, timeoutMs: 15000 };

export function setSearchApi(cfg = {}) {
  SEARCH_API = {
    provider: String(cfg.provider || '').toLowerCase(),
    key: String(cfg.key || '').trim(),
    count: Math.max(1, Math.min(20, Number(cfg.count) || 8)),
    timeoutMs: Math.max(1000, Number(cfg.timeoutMs) || 15000),
  };
}

/** 相册的边界由启动时喂进来，工具里就不用到处传配置 */
export function setPictureCfg(cfg = {}) {
  globalThis.__BOT_PIC_CFG = cfg && typeof cfg === 'object' ? cfg : {};
}

export function setVoiceCfg(cfg = {}) {
  globalThis.__BOT_VOICE_CFG = cfg && typeof cfg === 'object' ? cfg : {};
}

function voiceCfg() {
  return globalThis.__BOT_VOICE_CFG || {};
}

/** 语音真发出去了，通知外面一声（handler 靠这个知道"这轮出过声"） */
export function setVoiceSentHook(fn) {
  globalThis.__BOT_VOICE_SENT_HOOK = typeof fn === 'function' ? fn : null;
}

function noteVoiceSent(text, chat) {
  const hook = globalThis.__BOT_VOICE_SENT_HOOK;
  if (!hook) return;
  try {
    hook(text, chat);
  } catch { /* 记账出错别拖累发语音 */ }
}

/** 走接口拿 [{title, snippet, url}]；没配 key 返回 null，接口出错就抛 */
async function searchApi(words) {
  const { provider, key, count, timeoutMs } = SEARCH_API;
  if (!provider || !key) return null;

  const controller = new AbortController();
  const guard = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let url = '';
    let headers = { 'Content-Type': 'application/json' };
    let body = {};
    if (provider === 'bocha') {
      url = 'https://api.bochaai.com/v1/web-search';
      headers.Authorization = `Bearer ${key}`;
      body = { query: words, summary: true, count, page: 1 };
    } else if (provider === 'tavily') {
      url = 'https://api.tavily.com/search';
      headers.Authorization = `Bearer ${key}`;
      body = { query: words, search_depth: 'basic', max_results: count, include_answer: false };
    } else if (provider === 'serper') {
      url = 'https://google.serper.dev/search';
      headers['X-API-KEY'] = key;
      body = { q: words, num: count, hl: 'zh-cn' };
    } else {
      return null;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${provider} 返回 HTTP ${res.status}：${text.slice(0, 120)}`);
    const data = JSON.parse(text);

    const rows = [];
    if (provider === 'bocha') {
      const list = data?.data?.webPages?.value || data?.webPages?.value || [];
      for (const it of list) {
        rows.push({ title: it.name || it.title || '', snippet: it.summary || it.snippet || '', url: it.url || '' });
      }
    } else if (provider === 'tavily') {
      for (const it of data?.results || []) {
        rows.push({ title: it.title || '', snippet: it.content || '', url: it.url || '' });
      }
    } else {
      for (const it of data?.organic || []) {
        rows.push({ title: it.title || '', snippet: it.snippet || '', url: it.link || '' });
      }
    }
    return rows.filter((r) => String(r.title).trim().length >= 4);
  } finally {
    clearTimeout(guard);
  }
}

/** 接口搜回来的东西，拼成她看得懂的一段话：标题 + 一句摘要 */
function formatApiRows(words, rows) {
  const max = Math.min(rows.length, 6);
  const lines = [];
  for (let i = 0; i < max; i += 1) {
    const r = rows[i];
    const title = String(r.title || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    const snip = String(r.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    lines.push(`${i + 1}. ${title}${snip ? `——${snip}` : ''}`);
  }
  return `「${words}」查到 ${rows.length} 条，前 ${max} 条：\n${lines.join('\n')}`;
}

/** 搜索：配了接口先走接口，没配（或接口挂了）再用必应、百度、360、搜狗兜底 */
async function lookUp({ q }) {
  const words = String(q || '').trim();
  if (!words) return '没给关键词';

  if (SEARCH_API.provider && SEARCH_API.key) {
    try {
      const rows = await searchApi(words);
      if (rows && rows.length) return formatApiRows(words, rows);
      if (rows && !rows.length) return `「${words}」用接口查了，没查到东西，别硬编，就说没查着`;
    } catch (err) {
      // 接口挂了不耽误说话：退回抓网页，顺手留个痕
      console.warn(`[搜] 接口没通（${err.message}），改抓网页`);
    }
  }

  const parts = words.split(/[\s，,。.、:：;；!！?？]+/).filter((p) => p.length >= 2);
  const relevant = (t) => !parts.length || parts.some((p) => t.includes(p));
  const order = [
    ['Bing', 'bing'],
    ['百度', 'baidu'],
    ['360', '360'],
    ['搜狗', 'sogou'],
  ];
  const kept = []; // 每条：{ title, sources: ['百度','360'] }，同一条被几家报到，就在后面标出来
  let total = 0;
  // 四家并发去问，谁的先回来谁的结果先入列（入列顺序仍按 Bing、百度、360、搜狗）
  const answers = await Promise.allSettled(
    order.map(([, kind]) => searchTitles(kind, words).then((titles) => titles)),
  );
  for (let idx = 0; idx < order.length; idx += 1) {
    if (total >= 9) break;
    const label = order[idx][0];
    const settled = answers[idx];
    if (settled.status !== 'fulfilled') continue; // 这家没结果或被挡了，跳下一家
    const titles = Array.isArray(settled.value) ? settled.value : [];
    let added = 0;
    for (const raw of titles) {
      const clean = String((raw && raw.title) || raw || '').replace(/\s+/g, ' ').trim().slice(0, 90);
      const snippet = String((raw && raw.snippet) || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (clean.length < 5) continue;
      if (SEARCH_NOISE.test(clean)) continue;
      if (!relevant(clean)) continue;
      const dup = kept.find((k) => sameStory(k.title, clean));
      if (dup) {
        if (!dup.sources.includes(label)) dup.sources.push(label);
        if (!dup.snippet && snippet) dup.snippet = snippet;
        continue;
      }
      kept.push({ title: clean, snippet, sources: [label] });
      total += 1;
      added += 1;
      if (added >= 4 || total >= 9) break;
    }
  }
  if (!kept.length) return `「${words}」几个地方都看了，没搜出像样的东西，别硬编，就说没查着`;
  // 新华社、新京报这类正经媒体排前面，自媒体转载往后放
  const authority = (t) =>
    /新华社|人民日报|央视|新京报|澎湃|界面|财新|环球时报|中国新闻网|中国新闻|北青|南方周末|观察者|第一财经/.test(t)
      ? 1
      : 0;
  kept.sort((a, b) => authority(b.title) - authority(a.title));
  const lines = kept.map((k, i) => {
    const tag =
      k.sources.length > 1 ? `${k.sources.join('、')}都报了` : k.sources[0];
    return `${i + 1}. ${k.title}（${tag}）${k.snippet ? `——${k.snippet}` : ''}`;
  });
  return `「${words}」几个地方一起看的：\n${lines.join('\n')}`;
}

/** 新闻：没给话题就百度热搜，给了就必应新闻 */
async function lookNews({ topic }) {
  const t = String(topic || '').trim();
  if (t) {
    const html = await fetchText(`https://news.so.com/ns?q=${encodeURIComponent(t)}&pn=1`, {
      headers: { Referer: 'https://news.so.com/' },
    });
    const items = [];
    for (const m of html.match(/<h3[^>]*>[\s\S]*?<\/h3>/g) || []) {
      const title = stripTags(m).slice(0, 90);
      if (!title || items.includes(`- ${title}`)) continue;
      items.push(`- ${title}`);
      if (items.length >= 8) break;
    }
    return items.length ? `「${t}」最近的新闻：\n${items.join('\n')}` : `「${t}」最近没什么新闻`;
  }
  const raw = await fetchText('https://top.baidu.com/api/board?platform=wise&tab=realtime');
  const json = JSON.parse(raw);
  const cards = json.data?.cards || [];
  const inner = (cards[0]?.content?.[0]?.content || cards[0]?.content || []).slice(0, 12);
  if (!inner.length) return '热搜榜这会儿抓不到';
  return `现在热搜上：\n${inner
    .map((it, i) => `${i + 1}. ${it.word || it.query || ''}`)
    .filter((l) => l.length > 4)
    .join('\n')}`;
}

/** 行情：指数认名字，个股认六位代码 */
const SYMBOLS = {
  上证: 'sh000001',
  上证指数: 'sh000001',
  沪指: 'sh000001',
  深证成指: 'sz399001',
  深成指: 'sz399001',
  创业板指: 'sz399006',
  创业板: 'sz399006',
  科创50: 'sh000688',
  沪深300: 'sh000300',
  上证50: 'sh000016',
  中证500: 'sh000905',
  恒生指数: 'int_hangseng',
  恒指: 'int_hangseng',
  道琼斯: 'gb_$dji',
  纳斯达克: 'gb_$ixic',
  标普500: 'gb_$inx',
  黄金: 'hf_GC',
  金价: 'hf_GC',
  原油: 'hf_CL',
  比特币: 'btc_btcbtcusd',
  BTC: 'btc_btcbtcusd',
};

function sinaCode(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  if (SYMBOLS[s]) return SYMBOLS[s];
  if (SYMBOLS[s.toUpperCase()]) return SYMBOLS[s.toUpperCase()];
  if (/^(sh|sz|bj|hf|gb_|int_|rt_|btc_)/.test(s)) return s;
  if (/^\d{6}$/.test(s)) {
    if (/^6/.test(s)) return `sh${s}`;
    if (/^(0|3)/.test(s)) return `sz${s}`;
    if (/^(4|8)/.test(s)) return `bj${s}`;
  }
  return '';
}

async function lookQuote({ symbol }) {
  const code = sinaCode(symbol);
  if (!code) {
    const found = await lookUp({ q: `${symbol} 股票代码` });
    return `这个代码我没记住，翻了一下：\n${found.slice(0, 600)}`;
  }
  const raw = await fetchText(`https://hq.sinajs.cn/list=${code}`, {
    charset: 'gbk',
    headers: { Referer: 'https://finance.sina.com.cn/' },
  });
  const m = /="([^"]*)"/.exec(raw);
  const fields = (m?.[1] || '').split(',');
  if (!fields.length || !fields[0]) return `「${symbol}」这会儿查不到价`;
  const pctText = (v) => `${v >= 0 ? '+' : ''}${Number(v).toFixed(2)}%`;

  // 加密货币
  if (code.startsWith('btc_')) {
    const name = (fields.find((f) => /BTC\/USD|ETH\/USD/.test(f)) || '').replace(/\(.*\)/, '');
    const price = Number(fields[3]);
    return `${name || symbol} ${price || '?'}（${fields[0]} 报价）`;
  }
  // 外盘期货
  if (code.startsWith('hf_')) {
    const name = fields[13] || symbol;
    return `${name} ${fields[0]}（${fields[12] || ''}）`;
  }
  // 美股指数 / 个股
  if (code.startsWith('gb_')) {
    const name = fields[0];
    const now = fields[1];
    const pct = fields[2];
    return `${name} ${now}（${pctText(pct)}，${fields[3] || ''}）`;
  }
  // A 股 / 港股 / 内盘指数
  const name = fields[0];
  const now = Number(fields[3]);
  const prev = Number(fields[2]);
  const pct = prev ? ((now - prev) / prev) * 100 : 0;
  const open = fields[1];
  const high = fields[4];
  const low = fields[5];
  return `${name} ${now || '?'}（${pctText(pct)}）今开 ${open} 最高 ${high} 最低 ${low}`;
}

/** 汇率：open.er-api，人民币口径 */
const CN = {
 人民币: 'CNY', 元: 'CNY', 块: 'CNY',
 美元: 'USD', 美金: 'USD', 刀: 'USD',
 日元: 'JPY', 日币: 'JPY',
 欧元: 'EUR', 英镑: 'GBP', 港币: 'HKD', 港元: 'HKD',
 韩元: 'KRW', 卢布: 'RUB', 澳元: 'AUD', 加元: 'CAD', 新币: 'SGD', 新加坡元: 'SGD',
 泰铢: 'THB', 越南盾: 'VND', 台币: 'TWD', 新台币: 'TWD',
};

function currencyCode(x) {
  const s = String(x || '').trim();
  if (CN[s]) return CN[s];
  if (/^[A-Za-z]{3}$/.test(s)) return s.toUpperCase();
  return '';
}

async function lookFx({ from, to, amount }) {
  const f = currencyCode(from) || 'CNY';
  const t = currencyCode(to) || 'USD';
  const amt = Number(amount) > 0 ? Number(amount) : 1;
  const raw = await fetchText(`https://open.er-api.com/v6/latest/${f}`);
  const json = JSON.parse(raw);
  const rate = json.rates?.[t];
  if (!rate) return `${f} 兑 ${t} 的牌价查不到`;
  return `${amt} ${f} ≈ ${(amt * rate).toFixed(2)} ${t}（1 ${f} = ${rate} ${t}，${json.time_last_update_utc || ''}）`;
}

/** 网页：剥壳取正文，够她看个大概 */
async function openPage({ url }) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//.test(u)) return '这个链接不对';
  let html;
  try {
    html = await fetchText(u, { timeoutMs: 15000, validate: assertPublicUrl });
  } catch (err) {
    return `这个网页打不开：${String(err.message).slice(0, 60)}`;
  }
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
  const body = stripTags(html).slice(0, 1800);
  return `${stripTags(title).slice(0, 80)}\n${body}`;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'venv', '__pycache__', 'dist', 'build', 'logs', 'raw', '.vs', '.cache']);
const SECRET_RE = /(hmac\.key|\.key$|token|onebot_.*\.json|config\.json|runtime\.json|\.env|password)/i;

/**
 * 记忆、日志、配置是她的私事，不往外看。
 * 只按「路径段」拦，所以 `bot\src\tools.js` 不受影响（段名是 tools.js，不是 tools）。
 */
const HIDDEN_SEGMENTS = new Set([
  'data',
  'logs',
  '整理',
  'people',
  'private',
  'raw',
  'notes',
  'index',
  'archive',
  'daily',
  'export',
  'venv',
  'tools',
  'lagrange',
  '_setup',
  'node_modules',
  '.git',
  'config',
  'client',
  'native',
  'cache',
  'dist',
  'build',
]);

function isHiddenPath(rel) {
  return String(rel || '')
    .split(/[\\/]+/)
    .some((seg) => HIDDEN_SEGMENTS.has(seg.toLowerCase()));
}

function projectPath(p) {
  const abs = resolve(PROJECT_ROOT, String(p || '.').trim() || '.');
  if (abs !== PROJECT_ROOT && !abs.startsWith(PROJECT_ROOT + sep)) return null;
  return abs;
}

/** 看自己的目录：默认从项目根开始，深度最多 3 */
function lookTree({ path = '.', depth = 2 } = {}) {
  const abs = projectPath(path);
  if (!abs) return '那不在我这儿，我只住 D:\\QQBot 里面';
  if (isHiddenPath(relative(PROJECT_ROOT, abs))) return '记忆、日志、配置这些不往外看';
  const maxDepth = Math.max(1, Math.min(3, Number(depth) || 2));
  const lines = [];
  const walk = (dir, prefix, level) => {
    if (lines.length > 80) return;
    let items = [];
    try {
      items = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => (Number(b.isDirectory()) - Number(a.isDirectory())) || a.name.localeCompare(b.name));
    for (const it of items.slice(0, 40)) {
      if (it.isDirectory() && SKIP_DIRS.has(it.name)) continue;
      if (SECRET_RE.test(it.name)) continue;
      if (HIDDEN_SEGMENTS.has(it.name.toLowerCase())) continue;
      const full = resolve(dir, it.name);
      let size = '';
      if (!it.isDirectory()) {
        try {
          const b = statSync(full).size;
          size = b > 1024 * 1024 ? ` ${(b / 1024 / 1024).toFixed(1)}MB` : ` ${Math.max(1, Math.round(b / 1024))}KB`;
        } catch {}
      }
      lines.push(`${prefix}${it.isDirectory() ? '[d] ' : ''}${it.name}${size}`);
      if (it.isDirectory() && level < maxDepth) walk(full, `${prefix}  `, level + 1);
    }
  };
  walk(abs, '', 1);
  return lines.length ? lines.join('\n').slice(0, 1500) : '这儿是空的';
}

/** 读自己的文件：只看项目里的，读前面一段 */
function lookFile({ path, chars = 1200 } = {}) {
  const abs = projectPath(path);
  if (!abs) return '那不在我这儿，我只住 D:\\QQBot 里面';
  if (isHiddenPath(relative(PROJECT_ROOT, abs))) return '记忆、日志、配置这些不往外看';
  if (SECRET_RE.test(abs)) return '这个不能看，里面有钥匙';
  try {
    const st = statSync(abs);
    if (st.isDirectory()) return '这是个目录，得用 look_tree';
    if (st.size > 4 * 1024 * 1024) return '这文件太大了，我只读前面一段都不合适';
    const text = readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
    const n = Math.max(200, Math.min(3000, Number(chars) || 1200));
    return text.length > n ? `${text.slice(0, n)}\n……后面还有 ${text.length - n} 个字` : text;
  } catch (err) {
    return `打不开：${String(err.message).slice(0, 60)}`;
  }
}

/** 算数：只放行数字、四则、括号、百分号和少量 Math */
function lookCalc({ expr }) {
  const s = String(expr || '').replace(/[，,]/g, '');
  if (!s) return '没给算式';
  if (!/^(?:[0-9+\-*/%().\s]|Math\.(?:round|floor|ceil|abs|sqrt|pow|min|max|PI|E))*$/.test(s)) {
    return '这个算式我不敢算';
  }
  try {
    const v = Function(`"use strict";return (${s})`)();
    if (typeof v !== 'number' || !Number.isFinite(v)) return '算不出来';
    return `${s} = ${Math.round(v * 1e6) / 1e6}`;
  } catch {
    return '这个算式我不敢算';
  }
}

export const TOOL_LIST = [
  {
    type: 'function',
    function: {
      name: 'look_weather',
      description: '看某个城市现在的天气和未来三天。用户问天气、要不要带伞、冷不冷、穿什么，用这个。',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: '城市名，中文，比如 上海' } },
        required: ['city'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_up',
      description: '上网查一件事、一个人、一个东西、一句不知道的话。凡是你不确切的、可能过时的、需要最新说法的，都先查。',
      parameters: {
        type: 'object',
        properties: { q: { type: 'string', description: '要查的关键词，越具体越好' } },
        required: ['q'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_news',
      description: '看新闻。给话题就查那个话题最近的新闻；不给话题就看现在热搜上大家在聊什么。',
      parameters: {
        type: 'object',
        properties: { topic: { type: 'string', description: '话题关键词，留空就是看热搜' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_quote',
      description: '看股票、指数、黄金、原油、比特币的行情。指数可以直接给名字，个股给六位代码。',
      parameters: {
        type: 'object',
        properties: { symbol: { type: 'string', description: '指数名（上证指数/纳斯达克/黄金）或六位股票代码' } },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_fx',
      description: '换汇率。比如 100 美元多少人民币、一块钱能换多少日元。',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: '从哪种货币，中文或代码，如 美元 / USD' },
          to: { type: 'string', description: '换成哪种货币，如 人民币 / CNY' },
          amount: { type: 'number', description: '金额，默认 1' },
        },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_page',
      description: '打开一个具体网址看里面写了什么。用户给了链接、或需要看某个页面细节时用。',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: '完整网址，要带 http:// 或 https://' } },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_calc',
      description: '算账。加减乘除、百分比、括号，直接写算式交给它，别自己心算。',
      parameters: {
        type: 'object',
        properties: { expr: { type: 'string', description: '算式，如 (128*3+56)/7' } },
        required: ['expr'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_tree',
      description: '看自己电脑上的代码目录结构（只限 D:\\QQBot 的代码，记忆和日志不给看）。被问到你住哪、文件放哪、项目怎么组织的，先看一眼再答。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '相对 D:\\QQBot 的路径，如 bot\\src；不填就看整个项目' },
          depth: { type: 'number', description: '往下看几层，1-3，默认 2' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_document',
      description:
        '在自己那台机器上新建或改写一份文档存下来（md / txt / csv / json / docx）。用户要你写文件、整理成文档、存表格、导出 Word，就用这个；写完会顺手把文件发到当前聊天里。内容要写全，别写一半。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '文件名，带扩展名，如 会议纪要.docx / 名单.csv' },
          content: { type: 'string', description: '完整正文。docx 里以 # 开头的行会当标题，空行分段' },
          mode: {
            type: 'string',
            enum: ['overwrite', 'append'],
            description: 'overwrite 覆盖旧内容（旧版会自动留一份），append 接在末尾。默认 overwrite',
          },
          send: { type: 'boolean', description: '写完要不要把文件发到聊天里，默认发' },
        },
        required: ['name', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_document',
      description: '读回自己存过的文档，看看里面写了什么，或者确认刚才写得对不对。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '文件名，带扩展名' },
          chars: { type: 'number', description: '读多少字，默认 3000，最多 6000' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_documents',
      description: '看自己文档区里都存了哪些文件、多大、什么时候写的。被问"你写过什么""文件在哪"时用。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_picture',
      description:
        '把刚收到的图片存进自己的相册（data\\pics）。png/jpg/gif/webp/bmp/avif/heic/tiff/svg/ico 这些常见格式都收。人说“把这张图存下来”“记住我这个形象”“这图留着以后用”，就用这个，别再回答“图片是二进制存不了”。不给 url 就存这条消息里的图。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '给这张图起个能认出来的名字，不带扩展名，如 心-形象图' },
          url: { type: 'string', description: '图片地址；不填就抓当前消息里的图' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_pictures',
      description: '看看相册里存了哪些图、多大、什么时候存的。被问“你存了哪些图”“相册里有啥”时用。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '列几张，默认 20' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_picture',
      description: '把相册里的某张图发到当前聊天里，比如人说“把你存的那张发我看看”。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '相册里的图名，带不带扩展名都行' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'say_voice',
      description: '把一句话变成语音条发到当前聊天（用你自己的嗓子念出来），短句、情绪、私聊里撒娇或者人让你说话时用。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要念出来的话，口语一点，别带表情符号和链接，控制在两句以内' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'sing',
      description: '真唱一段歌，生成一条带旋律的语音条发到当前聊天（是唱，不是念歌词）。人说“唱首歌”“哼一段”“唱一个给我听”时用；歌词你自己写。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要唱的歌词，一两句到三四句，口语短句，别带表情符号和标记' },
          style: { type: 'string', description: '曲风和嗓音要求，比如“轻快民谣”“温柔低吟”“俏皮小调”；不填就默认温柔清唱' },
        },
        required: ['text'],
      },
    },
  },
];
function humanBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v}B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)}KB`;
  return `${(v / 1024 / 1024).toFixed(1)}MB`;
}

function fileUrl(absPath) {
  return 'file:///' + String(absPath).replace(/\\/g, '/').replace(/^\//, '');
}

async function uploadToChat(name, ctx) {
  const absPath = pathOf(name);
  if (!absPath) return { sent: false, why: '路径不对' };
  const onebot = ctx?.onebot;
  const chat = ctx?.ev?.chat;
  if (!onebot || !chat) return { sent: false, why: '这会儿没有聊天上下文，文件先存着了' };
  const params = { file: fileUrl(absPath), name };
  try {
    if (chat.kind === 'group') {
      await onebot.call('upload_group_file', { group_id: Number(chat.id), ...params }, { timeoutMs: 60000 });
    } else {
      await onebot.call('upload_private_file', { user_id: Number(chat.id), ...params }, { timeoutMs: 60000 });
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, why: `发不出去（${err.message}）` };
  }
}

async function writeDocumentTool({ name, content, mode = 'overwrite', send = true } = {}, ctx = {}) {
  const r = writeDoc({ name, content, mode });
  if (!r.ok) return `没写成：${r.reason}`;
  let line = `${r.mode === 'create' ? '新建' : r.mode === 'append' ? '追加到' : '覆盖了'} ${r.name}（${humanBytes(r.bytes)}，${r.chars} 字），存在 ${r.path}`;
  if (r.backedUp) line += `；旧版留了一份 ${r.backedUp}`;
  if (send !== false) {
    const s = await uploadToChat(r.name, ctx);
    line += s.sent ? '，已经发到这个聊天里了' : `，没发出去：${s.why}`;
  } else {
    line += '；没发到聊天里（你自己选的）';
  }
  return line;
}

async function readDocumentTool({ name, chars = 3000 } = {}) {
  const r = readDoc(name, Math.max(200, Math.min(6000, Number(chars) || 3000)));
  if (!r.ok) return `没读成：${r.reason}`;
  return `【${r.name}，共 ${r.chars} 字】\n${r.text}`;
}

async function listDocumentsTool() {
  const list = listDocs();
  if (!list.length) return '我这儿还没存文档';
  return list.slice(0, 30).map((f) => `${f.name}｜${humanBytes(f.size)}｜${f.at.slice(0, 16).replace('T', ' ')}`).join('\n');
}

/* 她的相册：存图、列图、发图 */
function picCfg() {
  return globalThis.__BOT_PIC_CFG || {};
}

/** 从当前这条消息里挑出图片（http 链接 / base64 / 本地路径 / 只给 file_id 的） */
function imagesInEvent(ev) {
  const out = [];
  const msg = ev?.message;
  if (Array.isArray(msg)) {
    for (const seg of msg) {
      if (seg?.type !== 'image') continue;
      const d = seg.data || {};
      const u = String(d.url || '').trim();
      const f = String(d.file || '').trim();
      if (/^https?:\/\//.test(u)) out.push({ url: u });
      else if (/^https?:\/\//.test(f)) out.push({ url: f });
      else if (f.startsWith('base64://')) out.push({ base64: f });
      else if (/^file:\/\//i.test(f)) {
        const p = decodeURIComponent(f.replace(/^file:\/\//i, ''));
        out.push({ path: p.replace(/^\//, '').replace(/\//g, '\\') });
      } else if (/^[A-Za-z]:[\\/]/.test(f)) out.push({ path: f });
      else if (f || d.file_id) out.push({ fileId: String(d.file_id || f), fileHash: String(d.file_hash || ''), busid: d.busid });
    }
  }
  // 兜底：直接啃 raw_message 里的 CQ:image，段结构变了也不至于一张抓不到
  if (!out.length) {
    const raw = String(ev?.raw_message || '');
    for (const m of raw.matchAll(/\[CQ:image,[^\]]*url=([^,\]]+)/g)) {
      const u = m[1].replace(/&amp;/g, '&').trim();
      if (/^https?:\/\//.test(u)) out.push({ url: u });
    }
  }
  return out;
}

/** 只给了 file_id 的，找协议端换一条能下载的直链 */
async function pictureUrlById(ctx, pic) {
  const onebot = ctx?.onebot;
  const ev = ctx?.ev;
  if (!onebot || !ev?.chat) return '';
  try {
    const params = { file_id: pic.fileId };
    if (pic.fileHash) params.file_hash = pic.fileHash;
    const isGroup = ev.chat.kind === 'group';
    const act = isGroup ? 'get_group_file_url' : 'get_private_file_url';
    if (isGroup) {
      params.group_id = Number(ev.chat.id);
      params.busid = Number(pic.busid || 0);
    } else {
      params.user_id = Number(ev.chat.id);
    }
    const r = await onebot.call(act, params, { timeoutMs: 15000 });
    return String(r?.url || r?.data?.url || r?.file || '');
  } catch {
    return '';
  }
}

async function savePictureTool({ name = '', url = '' } = {}, ctx = {}) {
  let target = { url: String(url || '').trim() };
  if (!target.url) {
    // 先把这条消息里能直接用的图找出来；handler 已经解析好链接的，优先用那份
    const pics = imagesInEvent(ctx?.ev);
    const fromCtx = Array.isArray(ctx?.imageUrls) ? ctx.imageUrls.filter((u) => /^(https?|data:image\/)/.test(String(u))) : [];
    if (!pics.length && fromCtx.length) {
      const u = String(fromCtx[0]);
      target = u.startsWith('data:image/')
        ? { base64: `base64://${u.slice(u.indexOf(',') + 1)}` }
        : { url: u };
    } else if (pics.length) {
      target = pics[0];
      if (target.fileId && !target.url) {
        const direct = await pictureUrlById(ctx, target);
        if (direct) target = { url: direct };
      }
      if (target.fileId && !target.url) {
        return `这张图我拿到了编号（${target.fileId}），但换不出能下载的地址，先没存成。`;
      }
    } else {
      const segTypes = Array.isArray(ctx?.ev?.message) ? ctx.ev.message.map((s) => s?.type).join('/') : typeof ctx?.ev?.message;
      ctx?.logger?.info(
        `[相册] 没抓到图 | 段=${segTypes} | post=${ctx?.ev?.post_type || ''} | raw=${String(ctx?.ev?.raw_message || '').slice(0, 140)}`,
      );
      return `这条消息里我没找到图（段：${segTypes || '空'}）。要存的话，把图发我再让我存，或者给我一个图片地址。`;
    }
  }
  const ev = ctx?.ev || {};
  const r = await savePicture(
    { name, ...target },
    picCfg(),
    { by: String(ev.userId || ''), scope: ev?.chat ? `${ev.chat.kind}:${ev.chat.id}` : '' },
  );
  if (!r.ok) return `没存成：${r.reason}`;
  return `存好了：${r.name}（${humanBytes(r.bytes)}），放在 ${r.path}。以后要发就让我 send_picture。`;
}

async function listPicturesTool({ limit = 20 } = {}) {
  const rows = listPictures(picCfg(), Math.max(1, Math.min(60, Number(limit) || 20)));
  if (!rows.length) return '相册还是空的，一张都没存';
  return rows.map((f, i) => `${i + 1}. ${f.name}｜${humanBytes(f.size)}｜${f.at.slice(0, 16).replace('T', ' ')}`).join('\n');
}

async function sendPictureTool({ name } = {}, ctx = {}) {
  const r = readPicture(name, picCfg());
  if (!r.ok) return `没发成：${r.reason}`;
  if (r.bytes > 4.5 * 1024 * 1024) return `这张太大（${humanBytes(r.bytes)}），QQ 发不出去`;
  const onebot = ctx?.onebot;
  const chat = ctx?.ev?.chat;
  if (!onebot || !chat) return '这会儿没有聊天上下文，图还在相册里';
  try {
    await onebot.send(chat, {
      text: '',
      segments: [{ type: 'image', data: { file: `base64://${r.buf.toString('base64')}` } }],
    });
    return `发了：${r.name}（${humanBytes(r.bytes)}）`;
  } catch (err) {
    return `没发出去：${err.message}`;
  }
}

async function sayVoiceTool({ text } = {}, ctx = {}) {
  const cfg = voiceCfg();
  if (cfg.enabled === false) return '语音这块现在是关着的';
  const onebot = ctx?.onebot;
  const chat = ctx?.ev?.chat;
  if (!onebot || !chat) return '这会儿没有聊天上下文，念不出来';
  const t = String(text || '').trim();
  if (!t) return '没说要念哪句话';
  const r = await synthesize(t, cfg);
  if (!r.ok) return `没念成：${r.reason}`;
  const url = `file:///${r.path.replace(/\\/g, '/')}`;
  try {
    await onebot.send(chat, { text: '', segments: [{ type: 'record', data: { file: url } }] });
  } catch (err) {
    return `字儿念出来了但没发出去：${String(err.message || err).slice(0, 80)}`;
  }
  noteVoiceSent(r.text, chat);
  return `发了一条语音（${Math.round(r.bytes / 1024)}K，${r.ms}ms），念的是：${r.text}${r.truncated ? '（太长，只念了前面一段）' : ''}`;
}

async function singTool({ text, style } = {}, ctx = {}) {
  const cfg = voiceCfg();
  if (cfg.enabled === false) return '语音这块现在是关着的';
  const onebot = ctx?.onebot;
  const chat = ctx?.ev?.chat;
  if (!onebot || !chat) return '这会儿没有聊天上下文，唱不出来';
  const t = String(text || '').trim();
  if (!t) return '没说要唱什么';
  // 群里只有被点名才开嗓：人多、又花钱，不主动唱
  if (chat.kind === 'group' && !ctx?.ev?.atSelf) {
    return '群里没点我名，我不擅自开嗓；想听就 @ 我一下再说唱。';
  }
  const mood = String(style || '').trim() || '温柔清亮，轻一点';
  const prompt = `用一位年轻女声演唱，${mood}。要真唱出来，有旋律、有起伏，不要念白。歌词是：“${t}”。`;
  let r = await sing(prompt, cfg);
  let firstReason = '';
  if (!r.ok) {
    // 火山那边偶尔会回个审核/限流之类的错，同一段词再试一次，多半能过
    firstReason = String(r.reason || '').slice(0, 60);
    await new Promise((res) => setTimeout(res, 1200));
    r = await sing(prompt, cfg);
    if (!r.ok) return `没唱成：${r.reason}（第一次：${firstReason}）`;
  }
  const url = `file:///${r.path.replace(/\\/g, '/')}`;
  try {
    await onebot.send(chat, { text: '', segments: [{ type: 'record', data: { file: url } }] });
  } catch (err) {
    return `唱出来了但没发出去：${String(err.message || err).slice(0, 80)}`;
  }
  noteVoiceSent(t, chat);
  const long = r.duration ? `，${Math.round(r.duration)}秒` : '';
  return `唱完发出去了（${Math.round(r.bytes / 1024)}K${long}），唱的是：${t}`;
}

const RUNNERS = {
  look_weather: lookWeather,
  look_up: lookUp,
  look_news: lookNews,
  look_quote: lookQuote,
  look_fx: lookFx,
  open_page: openPage,
  look_calc: lookCalc,
  look_tree: lookTree,
  look_file: lookFile,
  write_document: writeDocumentTool,
  read_document: readDocumentTool,
  list_documents: listDocumentsTool,
  save_picture: savePictureTool,
  list_pictures: listPicturesTool,
  send_picture: sendPictureTool,
  say_voice: sayVoiceTool,
  sing: singTool,
};

export async function runTool(name, args = {}, { logger, ...ctx } = {}) {
  const fn = RUNNERS[name];
  if (!fn) return `没有「${name}」这个本事`;
  const startedAt = Date.now();
  try {
    const out = await fn(args || {}, ctx);
    const tag = name === 'sing' ? '唱' : '看';
    logger?.info(
      `[${tag}] ${name} ${JSON.stringify(args).slice(0, 120)} → ${String(out).length}字 ${Date.now() - startedAt}ms ${
        tag === '唱' ? String(out).replace(/\n/g, ' ').slice(0, 70) : ''
      }`,
    );
    return String(out || '（什么都没看到）').slice(0, 2400);
  } catch (err) {
    logger?.warn(`[看] ${name} 失败：${err.message}`);
    return `这次没看成：${err.message}。别硬编，就说没看清或者换个说法。`;
  }
}

/* 核过的自写功能挂成 self_xxx：一个导出函数一个工具，她自己看得见、也真能调 */
const usedToolNames = new Set(Object.keys(RUNNERS));
for (const item of listEnabled()) {
  const fns = listExports(item.file);
  const targets = fns.length ? fns : [''];
  for (const fn of targets) {
    let toolName = fn ? `self_${fn}` : `self_${item.name}`;
    if (usedToolNames.has(toolName)) toolName = `self_${item.name}_${fn || 'main'}`;
    usedToolNames.add(toolName);
    TOOL_LIST.push({
      type: 'function',
      function: {
        name: toolName,
        description:
          `${item.use || '她自己写的小功能'}。` +
          `——这是你自己写、人核过、现在真挂在身上的那个${fn ? `（${fn}）` : ''}，能用就用，别心算。`,
        parameters: {
          type: 'object',
          properties: { input: { type: 'string', description: '丢给它算的那句话、那个数或那段文本' } },
          required: ['input'],
        },
      },
    });
    RUNNERS[toolName] = ({ input } = {}) => runSelfCode(item.name, input, fn);
  }
}
