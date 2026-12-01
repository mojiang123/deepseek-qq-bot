/**
 * 文本工具：OneBot 消息解析、Markdown 降级、长消息切分、CQ 转义。
 * 目标平台是 QQ：不支持 Markdown，单条消息长度有限，@ 需要单独的消息段。
 */

const CQ_PATTERN = /\[CQ:([a-zA-Z0-9_.-]+)((?:,[^\]]*)?)\]/g;

/** OneBot 文本转义的反向操作（只处理文本里合法的转义序列） */
export function unescapeCQ(text) {
  return text
    .replace(/&#91;/g, '[')
    .replace(/&#93;/g, ']')
    .replace(/&#44;/g, ',')
    .replace(/&amp;/g, '&');
}

export function escapeCQ(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;');
}

/** 解析 "k=v,k2=v2" 形式的 CQ 参数 */
function parseCQParams(raw) {
  const params = {};
  if (!raw) return params;
  for (const part of raw.replace(/^,/, '').split(',')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    params[key] = unescapeCQ(part.slice(idx + 1));
  }
  return params;
}

/**
 * 把 OneBot 的 message（string 或 segment 数组）解析成统一结构。
 * @returns {{text: string, atSelf: boolean, atAll: boolean, images: number, replyId: string|null, segments: Array}}
 */
export function parseMessage(message, selfId) {
  const segments = [];
  let text = '';
  let atSelf = false;
  let atAll = false;
  let images = 0;
  let replyId = null;
  const self = String(selfId || '');

  if (typeof message === 'string') {
    let lastIndex = 0;
    CQ_PATTERN.lastIndex = 0;
    let match;
    while ((match = CQ_PATTERN.exec(message)) !== null) {
      const plain = message.slice(lastIndex, match.index);
      if (plain) {
        text += unescapeCQ(plain);
        segments.push({ type: 'text', data: { text: unescapeCQ(plain) } });
      }
      lastIndex = match.index + match[0].length;
      const type = match[1];
      const params = parseCQParams(match[2]);
      if (type === 'at') {
        const qq = String(params.qq || '');
        if (qq === 'all') atAll = true;
        else if (qq === self) atSelf = true;
        segments.push({ type: 'at', data: { qq } });
      } else if (type === 'image') {
        images += 1;
        segments.push({ type, data: params });
      } else if (type === 'reply') {
        replyId = params.id || null;
        segments.push({ type, data: params });
      } else if (
        type === 'face' ||
        type === 'mface' ||
        type === 'record' ||
        type === 'video' ||
        type === 'file'
      ) {
        segments.push({ type, data: params });
      }
    }
    const tail = message.slice(lastIndex);
    if (tail) {
      text += unescapeCQ(tail);
      segments.push({ type: 'text', data: { text: unescapeCQ(tail) } });
    }
  } else if (Array.isArray(message)) {
    for (const seg of message) {
      if (!seg || typeof seg !== 'object') continue;
      const type = seg.type;
      const data = seg.data || {};
      if (type === 'text') {
        const t = String(data.text ?? '');
        text += t;
        segments.push({ type: 'text', data: { text: t } });
      } else if (type === 'at') {
        const qq = String(data.qq ?? '');
        if (qq === 'all') atAll = true;
        else if (qq === self) atSelf = true;
        segments.push({ type: 'at', data: { qq } });
      } else if (type === 'image') {
        images += 1;
        segments.push({ type, data });
      } else if (type === 'reply') {
        replyId = data.id ? String(data.id) : null;
        segments.push({ type, data });
      } else {
        segments.push({ type, data });
      }
    }
  }

  return { text, atSelf, atAll, images, replyId, segments };
}

/** 去掉首尾空白、把全角空格和零宽字符处理掉 */
export function normalizeText(text) {
  return String(text || '')
    .replace(/\u200b|\u200c|\u200d|\ufeff/g, '')
    .replace(/^\s+|\s+$/g, '');
}

/**
 * 把模型输出的 Markdown 降级成适合 QQ 显示的纯文本。
 * QQ 不渲染 Markdown，保留符号只会让消息变难读。
 */
export function stripMarkdown(input) {
  let text = String(input || '').replace(/\r\n/g, '\n');

  // 代码块：去掉围栏，保留代码，缩进两格
  text = text.replace(/```[a-zA-Z0-9_+-]*\n?([\s\S]*?)```/g, (_m, code) => {
    const body = code.replace(/\n+$/g, '');
    return body
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n');
  });

  // 行内代码
  text = text.replace(/`([^`\n]+)`/g, '$1');
  // 图片
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  // 链接：[文字](url) -> 文字 (url)
  text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label, url) => {
    if (!url || url === label) return label;
    return `${label} (${url})`;
  });
  // 标题
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  // 粗体 / 斜体 / 删除线
  text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, '$1');
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '$1');
  text = text.replace(/(?<!\w)__([^_\n]+)__(?!\w)/g, '$1');
  text = text.replace(/\*([^*\n]+)\*/g, '$1');
  text = text.replace(/~~([^~\n]+)~~/g, '$1');
  // 引用与分割线
  text = text.replace(/^\s{0,3}>\s?/gm, '');
  text = text.replace(/^\s{0,3}([-*_])\1{2,}\s*$/gm, '————————');
  // 表格分隔行
  text = text.replace(/^\s*\|?[\s:|-]{5,}\|?\s*$/gm, '');
  // HTML 标签
  text = text.replace(/<\/?[a-zA-Z][^>\n]*>/g, '');
  // 三行以上空行压成一行
  text = text.replace(/\n{3,}/g, '\n\n');

  return text.trim();
}

/**
 * 把一段回复按空行拆成几条，像真人连着发的消息。
 * 一条消息里不留空行（QQ 里空行看着像断句断了），最多 max 条，多的并到最后一条。
 */
export function splitBubbles(text, max = 3) {
  const src = String(text || '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!src) return [];
  const parts = src
    .split(/\n{2,}/)
    .map((s) => s.replace(/\n{3,}/g, '\n\n').trim())
    .filter(Boolean);
  if (!parts.length) return [];
  if (parts.length === 1) return [parts[0]];

  const limit = Math.max(1, max | 0);
  if (parts.length <= limit) return parts;
  const kept = parts.slice(0, limit - 1);
  kept.push(parts.slice(limit - 1).join('\n'));
  return kept;
}

/**
 * 把过长的回复切成多条消息，尽量在段落/句子边界断开。
 * QQ 单条消息有长度限制，这里留足余量。
 */
export function splitMessage(text, limit = 1200) {
  const source = String(text || '').trim();
  if (!source) return [];
  // 配错 0 / 负数会让 rest 永远切不动、事件循环卡死，这里兜底
  const safeLimit =
    Number.isFinite(limit) && limit > 0 ? Math.max(1, Math.floor(limit)) : 1200;
  if (source.length <= safeLimit) return [source];

  const chunks = [];
  let rest = source;

  while (rest.length > safeLimit) {
    const window = rest.slice(0, safeLimit);
    let cut = -1;
    for (const sep of ['\n\n', '\n', '。', '！', '？', '；', '. ', '! ', '? ', ';', '，', ',', ' ']) {
      const idx = window.lastIndexOf(sep);
      if (idx > safeLimit * 0.55) {
        cut = idx + sep.length;
        break;
      }
    }
    if (cut <= 0) cut = safeLimit;

    const chunk = rest.slice(0, cut).trimEnd();
    if (chunk) chunks.push(chunk);
    rest = rest.slice(cut).trimStart();
  }

  if (rest) chunks.push(rest);
  return chunks;
}

/** 粗略估算 token（中文按 1 字 ≈ 1 token，英文按 4 字符 ≈ 1 token） */
export function estimateTokens(text) {
  const s = String(text || '');
  let cjk = 0;
  for (const ch of s) {
    if (/[\u4e00-\u9fff\u3040-\u30ff]/.test(ch)) cjk += 1;
  }
  const other = Math.max(0, s.length - cjk);
  return cjk + Math.ceil(other / 4);
}

export function looksLikeQuestion(text) {
  return String(text || '').trim().length > 0;
}
