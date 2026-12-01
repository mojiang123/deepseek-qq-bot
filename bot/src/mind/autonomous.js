/**
 * 自主发言：不靠"必须 @"，也不靠定时必说。
 * 判断权交给模型——想接就说一句，不想接只回 SKIP。
 * 代码只做兜底闸：最小间隔、每小时上限、静默时段、自我重复。
 */

import { stripMarkdown } from '../text.js';

function bigrams(text) {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[^0-9a-z\u4e00-\u9fff]/g, '');
  const set = new Set();
  for (let i = 0; i < clean.length - 1; i += 1) set.add(clean.slice(i, i + 2));
  if (clean.length === 1) set.add(clean);
  return set;
}

function similarity(a, b) {
  const ga = bigrams(a);
  const gb = bigrams(b);
  if (!ga.size || !gb.size) return 0;
  let n = 0;
  for (const g of ga) if (gb.has(g)) n += 1;
  return n / Math.min(ga.size, gb.size);
}

export class AutonomousEngine {
  constructor({ config, llm, mind, onebot, logger, handler }) {
    this.cfg = config.bot.autonomous || {};
    this.llm = llm;
    this.mind = mind;
    this.onebot = onebot;
    this.logger = logger;
    this.handler = handler;
    this.timer = null;
    this.lastSpeak = new Map();
    this.window = new Map();
    this.recent = new Map();
    this.busy = new Set();
    this.timers = new Map();
    this.lastJudge = new Map();
  }

  start() {
    if (!this.cfg.enabled) {
      this.logger.info('自主发言：未开启');
      return;
    }
    const sec = Math.max(30, this.cfg.tickSeconds || 180);
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      this.tick().catch((err) => this.logger.warn(`自主发言异常：${err.message}`));
    }, sec * 1000);
    const quietText = (this.cfg.quietHours || []).length
      ? `静默 ${(this.cfg.quietHours || []).join('-')} 点`
      : '静默时段不限';
    const capText = this.cfg.maxPerHour > 0 ? `上限 ${this.cfg.maxPerHour}/时` : '不设上限';
    this.logger.info(
      `自主发言：开启 | 每 ${sec}s 巡检 | 间隔≥${this.cfg.minGapSeconds}s | ${capText} | ${quietText}`,
    );
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** 被 @ 直接答过的话也记进"我最近说过"，防止紧接着再自主补一遍 */
  noteSelfSay(gid, text) {
    const g = String(gid);
    const clean = String(text || '').trim();
    if (!g || !clean) return;
    const recent = this.recent.get(g) || [];
    recent.push(clean);
    this.recent.set(g, recent.slice(-Math.max(3, this.cfg.dedupeWindow || 3)));
    this.lastSpeak.set(g, Date.now());
  }

  inQuiet(hour) {
    const [a, b] = this.cfg.quietHours || [];
    if (a === undefined || b === undefined) return false;
    if (a <= b) return hour >= a && hour < b;
    return hour >= a || hour < b;
  }

  isQuestion(text) {
    return /[？?]|吗$|呢$|怎么|为啥|为什么|是不是|有没有|多少|几点|咋办|如何/.test(
      String(text || ''),
    );
  }

  /** 群里每来一条消息，都把现场读完；安静下来几秒后才裁决要不要接 */
  observe(gid) {
    if (!this.cfg.enabled) return;
    if (this.inQuiet(new Date().getHours())) return;
    const g = String(gid);
    const now = Date.now();
    const debounce = (this.cfg.debounceSeconds ?? 8) * 1000;
    const floor = (this.cfg.judgeMinGapSeconds ?? 20) * 1000;
    const since = now - (this.lastJudge.get(g) || 0);
    const wait = Math.max(debounce, floor - since);
    clearTimeout(this.timers.get(g));
    const timer = setTimeout(() => {
      this.judge(g).catch((err) => this.logger.warn(`[读] 群${g} 裁决失败：${err.message}`));
    }, wait);
    timer.unref?.();
    this.timers.set(g, timer);
  }

  /** 读完最近一整段现场，交给模型决定说不说 */
  async judge(gid) {
    const now = Date.now();
    this.lastJudge.set(gid, now);
    if (this.busy.has(gid)) return;
    const ctx = this.handler.groupContext?.get(gid);
    const msgs = (ctx?.messages || []).filter((m) => m && m.text);
    if (!msgs.length) return;
    const last = msgs[msgs.length - 1];
    if (last.name === '我') return; // 最后是我说的，场上没人等我接
    // 最后一句是在叫我：应答那条线会处理，这里别抢（只叫一声的也归应答）
    if (last.atSelf) return;
    // 最后一句是在 @ 别人：那是叫别人，不插嘴
    if (last.atOther) {
      this.logger.info(`[读] 群${gid} 判断=不接 原因=在叫别人`);
      return;
    }
    // 群里改成每句都回之后，正常应答可能还在写；这时再自主说一句就是同一件事说两遍
    if (this.handler.replying?.has(`g:${gid}`)) return;
    const minGap = this.cfg.minGapSeconds ?? 90;
    if (minGap > 0 && now - (this.lastSpeak.get(gid) || 0) < minGap * 1000) {
      this.logger.info(`[读] 群${gid} 判断=不接 原因=刚说过话`);
      return;
    }
    // 刚点名字答过一句，就别再“自主”补一遍同个话题，群里看着像复读；0 = 不限
    const afterReply = (this.cfg.afterReplySeconds ?? 45) * 1000;
    const lastReply = this.handler.lastReplyAt?.get(`g:${gid}`) || 0;
    if (afterReply > 0 && now - lastReply < afterReply) {
      this.logger.info(`[读] 群${gid} 判断=不接 原因=刚答过`);
      return;
    }
    const win = (this.window.get(gid) || []).filter((t) => now - t < 3600000);
    const cap = this.cfg.maxPerHour ?? 8;
    if (cap > 0 && win.length >= cap) {
      this.logger.info(`[读] 群${gid} 判断=不接 原因=这一小时说得够多了`);
      return;
    }
    const gapSec = (now - last.at) / 1000;
    this.busy.add(gid);
    try {
      await this.speak(gid, msgs, '现场', gapSec);
    } finally {
      this.busy.delete(gid);
    }
  }

  /** 一次巡检：只兜底冷场，有人说话的热闹场面由每条消息触发 */
  async tick() {
    if (!this.cfg.enabled) return;
    if (this.inQuiet(new Date().getHours())) return;

    const groups = this.handler.groupContext;
    if (!groups || !groups.size) return;
    const now = Date.now();

    for (const [gid, ctx] of groups) {
      if (this.cfg.allowGroups?.length && !this.cfg.allowGroups.includes(gid)) continue;
      if (this.busy.has(gid)) continue;

      const msgs = (ctx.messages || []).filter((m) => m && m.text);
      if (msgs.length < 2) continue;

      const last = msgs[msgs.length - 1];
      // 群里没人说话，才由定时器起个头。
      // 上一条要是自己开的头，说明没人接——先停着，过一阵才允许换个话头再试，绝不追问。
      let gapSec = (now - last.at) / 1000;
      if (last.name === '我') {
        const sinceSpeak = now - (this.lastSpeak.get(gid) || 0);
        const retryMs = (this.cfg.coldStartRetryMinutes ?? 20) * 60 * 1000;
        if (sinceSpeak < retryMs) continue;
        gapSec = sinceSpeak / 1000;
      }

      if (gapSec < (this.cfg.coldStartMinutes || 4) * 60) continue;
      const minGap = this.cfg.minGapSeconds ?? 90;
      if (minGap > 0 && now - (this.lastSpeak.get(gid) || 0) < minGap * 1000) continue;
      const win = (this.window.get(gid) || []).filter((t) => now - t < 3600000);
      const cap = this.cfg.maxPerHour ?? 8;
      if (cap > 0 && win.length >= cap) continue;

      this.busy.add(gid);
      try {
        await this.speak(gid, msgs, '冷场', gapSec);
      } catch (err) {
        this.logger.warn(`[自主] 群${gid} 失败：${err.message}`);
      } finally {
        this.busy.delete(gid);
      }
    }
  }

  /** 群里读完全部现场：只判断接不接。要接就走完整应答，不接就闭嘴 */
  async answerOrSkip(gid, msgs, gapSec) {
    const key = `g:${gid}`;
    if (this.handler.replying?.has(key)) {
      this.logger.info(`[读] 群${gid} 判断=不接 原因=正在回答`);
      return;
    }
    const n = Math.min(this.cfg.contextMessages || 15, msgs.length);
    const lines = msgs
      .slice(-n)
      .map((m) => `${m.name}：${m.text}`)
      .join('\n');
    const last = msgs[msgs.length - 1];
    const sys = [
      '你在群里看人聊天，要不要插一句，你自己判断。别抢话，别当话痨。',
      '不接：这句话是在 @ 别人；明显是两个人之间的事；两人一来一往聊得正顺，你插进去只会打断；纯表情、复读接龙；你没话可说只是想刷存在感。',
      '可以接：有人问你、有人叫你名字、话题正好是你懂的或你关心的、有人犯难你想帮、场子冷了很久没人说话。',
      '默认是 SKIP。拿不准就别开口——沉默不出错，插错一句才尴尬。',
      '你刚说过话、或者这话你刚问过，就别再来一句，别追着人问。',
      '只回一个词：YES 或 SKIP。别写别的字，别解释。',
    ].join('\n');
    let raw = '';
    try {
      const res = await this.llm.chat(
        [
          { role: 'system', content: sys },
          { role: 'user', content: `最近这些：\n${lines}\n\n（接不接？）` },
        ],
        { maxTokens: 12, temperature: 0.2 },
      );
      raw = String(res.content || '').trim();
    } catch (err) {
      this.logger.warn(`[读] 群${gid} 判断失败：${err.message}`);
      return;
    }
    if (!/YES/i.test(raw)) {
      this.logger.info(`[读] 群${gid} 判断=不说话 原因=现场 静默=${Math.round(gapSec)}s`);
      return;
    }
    if (!last || !last.text) return;
    this.logger.info(`[读] 群${gid} 判断=接 交给完整应答`);
    await this.handler.answerAsRead(gid, last.userId, last.text, last.name);
  }

  async speak(gid, msgs, reason, gapSec) {
    const key = `g:${gid}`;
    // 现场读到的：只判断回不回，怎么回交给完整应答
    if (reason === '现场') {
      await this.answerOrSkip(gid, msgs, gapSec);
      return;
    }
    // 正有人被点名字、机器人在写答案，这时候插一句只会打岔，先让道
    if (reason === '现场' && this.handler.replying?.has(key)) {
      this.logger.info(`[读] 群${gid} 判断=不接 原因=正在回答`);
      return;
    }
    const mem = this.mind ? this.mind.buildContext(key, { who: '' }) : { indexText: '' };
    const n = Math.min(this.cfg.contextMessages || 15, msgs.length);
    const lines = msgs
      .slice(-n)
      .map((m) => `${m.name}：${m.text}`)
      .join('\n');

    const nudge =
      reason === '冷场'
        ? [
            '这边静了一阵子，没人说话。你自己起个话头，说一句就走。',
            '可以顺着刚才聊的事往下带一句，可以说点眼前应景的（现在几点、今天什么日子、你在想的事），也可以拿你记得的、他之前提过的事开头。',
            '别问“在吗”“都睡了吗”“有人吗”这种空话；别一下问两个问题等人答；别自己把话接下去。',
          ].join('\n')
        : '这是群里刚说的话，你从头到尾看完了。接不接、怎么接，你自己判断。要接就接在那句话上，别抢别人已经答过的，也别自己拐到别的话题。';

    let rosterText = '';
    let members = [];
    if (this.handler.config.bot.atMembers) {
      try {
        const roster = await this.handler.groupRoster({
        groupId: gid,
        chat: { kind: 'group', id: gid },
      });
        members = roster.members || [];
        if (roster.text) rosterText = `${roster.text}\n要喊谁就写 @名字，最多喊一个，没由头就谁也不喊。`;
      } catch {}
    }

    const system = [
      this.handler.config.deepseek.systemPrompt,
      this.handler.nowText(),
      mem.indexText,
      rosterText,
      '【这一刻没人点你名，你想开口就开口】',
      nudge,
      '回不回、说什么，你自己看情况定。想接就自然接一句；不想接、插不上，就不出声，别硬凑。',
      '别人聊他们自己的事，不代表在问你。',
      '别复述、别总结别人刚说的话，别抢别人已经答过的话。',
      '真要接就接在那句话上，别自己拐到别的话题去。',
      '不想接、插不上、说了会扫兴，就只回 SKIP，一个字都别多。',
      reason === '冷场' ? '这次是你自己起的头：说一句就走，别问两个问题、别等人答、别自问自答；没人接就放着。' : '',
      '如果之前答应过别人什么事，现在可以顺口提一句。',
      '说人话，两三句就够，别写小作文。别总结、别列点、别说"我记得"、别客套、别用括号解释。',
      '只写你要说的那句话，别在开头带"谁谁："这种名字前缀。',
    ]
      .filter(Boolean)
      .join('\n\n');

    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: `最近这些：\n${lines}\n\n（轮到你了，说还是不说？）` },
    ];

    const res = await this.llm.chat(messages, { maxTokens: 200, temperature: 0.9 });
    let text = String(res.content || '')
      .trim()
      .replace(/^["“”']|["“”']$/g, '')
      .trim();
    // 模型爱学上下文的样子，把“某某：”这种旁白前缀带出来，剥掉
    text = text.replace(/^([^\n：:]{1,16})[：:]\s*/, (m, name) =>
      msgs.some((x) => x.name === name.trim()) ? '' : m,
    ).trim();

    const skip =
      !text || /^(SKIP|skip|跳过|不说了|算了)$/.test(text) || text.includes('SKIP');
    if (skip) {
      this.logger.info(`${reason === '现场' ? '[读]' : '[自主]'} 群${gid} 判断=不说话 原因=${reason} 静默=${Math.round(gapSec)}s`);
      return;
    }

    // 和正常回答一样：标记行不进群、markdown 去掉
    text = text.replace(/^\s*\[\[(记|忘|想)\]\].*$/gm, '').trim();
    if (this.handler.config.bot.stripMarkdown) text = stripMarkdown(text);
    if (!text) return;

    if (this.cfg.qualityGate !== false && text.length > 240) {
      this.logger.info(`[自主] 群${gid} 判断=丢弃 原因=${reason} 太长(${text.length}字)`);
      return;
    }
    // 发送这一下和正常应答排同一个队列：谁在前谁先说，绝不在人家正在写字时插嘴
    const queue = this.handler.queue;
    const publish = async () => {
      const answeredAt = this.handler.lastReplyAt?.get(key) || 0;
      if (reason === '现场') {
        this.logger.info(
          `[读] 群${gid} 复查 key=${key} 上次答话=${answeredAt ? `${Math.round((Date.now() - answeredAt) / 1000)}s前` : '无记录'}`,
        );
      }
      const afterReplyMs = (this.cfg.afterReplySeconds ?? 45) * 1000;
      if (reason === '现场' && afterReplyMs > 0 && Date.now() - answeredAt < afterReplyMs) {
        this.logger.info(`[读] 群${gid} 判断=不接 原因=刚答过（落地前复查）`);
        return;
      }
      const recent = this.recent.get(gid) || [];
      if (this.cfg.qualityGate !== false && recent.some((t) => similarity(t, text) > 0.5)) {
        this.logger.info(`[自主] 群${gid} 判断=丢弃 原因=${reason} 跟之前说的太像`);
        return;
      }

      let segments = null;
      if (members.length && text.includes('@')) {
        const built = this.handler.buildAtSegments(text, members);
        if (built.some((s) => s.type === 'at')) segments = built;
      }
      await this.onebot.send({ kind: 'group', id: gid }, { text: segments ? '' : text, segments });
      try {
        this.handler?.recordSay?.({ kind: 'group', id: gid }, { userId: 'self', sender: { nickname: '我（自己起的头）' } }, text);
      } catch {}

      this.lastSpeak.set(gid, Date.now());
      const win = this.window.get(gid) || [];
      win.push(Date.now());
      this.window.set(gid, win);
      recent.push(text);
      this.recent.set(gid, recent.slice(-Math.max(3, this.cfg.dedupeWindow || 3)));

      this.handler.sessions.append(key, { role: 'assistant', content: text });
      if (this.mind) this.mind.observe(key, { who: '我', text });

      // 自己的话也塞回现场，下一轮判断才连得上
      const ctx = this.handler.groupContext?.get(String(gid));
      if (ctx && Array.isArray(ctx.messages)) {
        ctx.messages.push({ name: '我', text, at: Date.now(), userId: 'self' });
        while (ctx.messages.length > 30) ctx.messages.shift();
      }

      this.logger.info(
        `${reason === '现场' ? '[读]' : '[自主]'} 群${gid} 判断=开口 原因=${reason} 静默=${Math.round(gapSec)}s 内容="${text}"`,
      );
    };

    if (queue && typeof queue.run === 'function') {
      await queue.run(key, publish);
    } else {
      await publish();
    }
  }
}
