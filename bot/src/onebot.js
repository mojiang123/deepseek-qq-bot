/**
 * OneBot v11 客户端：通过 HTTP API 调协议端（SnowLuma），并校验事件来源。
 */

export class OneBotError extends Error {
  constructor(message, action) {
    super(message);
    this.name = 'OneBotError';
    this.action = action;
  }
}

export class OneBotClient {
  constructor({ base, token, logger }) {
    this.base = String(base || '').replace(/\/+$/, '');
    this.token = token || '';
    this.logger = logger;
    this.memberCache = new Map();
    this.shareCache = new Map();
  }

  /** 临时会话要我俩共同的群号：协议端上报里没带，就自己从群成员名单里找 */
  async findShareGroup(userId) {
    const uid = String(userId);
    const hit = this.shareCache.get(uid);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.gid;
    let gid = null;
    try {
      const groups = await this.groupList();
      for (const g of Array.isArray(groups) ? groups : []) {
        const id = String(g.group_id ?? '');
        if (!id) continue;
        try {
          const members = await this.groupMembers(id);
          if (members.some((m) => m.qq === uid)) {
            gid = id;
            break;
          }
        } catch {
          // 这个群查不到就跳过
        }
      }
    } catch (err) {
      this.logger?.warn?.(`找共同群失败：${err.message}`);
    }
    this.shareCache.set(uid, { gid, at: Date.now() });
    if (gid) this.logger?.info?.(`临时会话：${uid} 和我在群 ${gid}，回话带上这个群`);
    return gid;
  }

  /** 群成员名单，缓存 10 分钟；取不到就返回上次的（没有就空） */
  async groupMembers(groupId, { ttlMs = 10 * 60 * 1000 } = {}) {
    const key = String(groupId);
    const hit = this.memberCache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.list;
    try {
      const data = await this.call(
        'get_group_member_list',
        { group_id: Number(groupId) },
        { timeoutMs: 15000 },
      );
      const list = (Array.isArray(data) ? data : []).map((m) => ({
        qq: String(m.user_id ?? ''),
        card: String(m.card || '').trim(),
        nickname: String(m.nickname || '').trim(),
      })).filter((m) => m.qq);
      this.memberCache.set(key, { at: Date.now(), list });
      return list;
    } catch (err) {
      this.logger?.warn?.(`群成员列表取不到 ${groupId}：${err.message}`);
      return hit ? hit.list : [];
    }
  }

  async call(action, params = {}, { timeoutMs = 20000 } = {}) {
    const url = `${this.base}/${action}`;
    const headers = { 'Content-Type': 'application/json' };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    let raw = '';
    try {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(params),
        signal: controller.signal,
      });
      // 读 body 也在超时保护内，避免响应头回来、body 卡住时永久挂起
      raw = await res.text();
    } catch (err) {
      throw new OneBotError(
        `接口 ${action} 调用失败：${err.name === 'AbortError' ? '超时' : err.message}`,
        action,
      );
    } finally {
      clearTimeout(timer);
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new OneBotError(`接口 ${action} 返回的不是 JSON（HTTP ${res.status}）`, action);
    }
    if (body.status !== 'ok' || body.retcode !== 0) {
      throw new OneBotError(
        `接口 ${action} 调用失败：retcode=${body.retcode} ${body.message || body.wording || ''}`.trim(),
        action,
      );
    }
    return body.data;
  }

  /** 发消息。segments 是拼好的消息段数组；没有就按 text + mentionUserId 组 */
  async send(chat, { text, mentionUserId, segments }) {
    let message;
    if (Array.isArray(segments) && segments.length) {
      message = segments;
    } else {
      message = [];
      if (mentionUserId) message.push({ type: 'at', data: { qq: String(mentionUserId) } });
      if (text) message.push({ type: 'text', data: { text } });
    }
    if (!message.length) return;

    // 临时会话：协议端不会告诉我来源群，得自己从共同群里找，找到才能把话发回去
    let tempGroup = chat.tempGroup || '';
    if (chat.kind !== 'group' && chat.temp && !tempGroup) {
      tempGroup = (await this.findShareGroup(chat.id)) || '';
    }

    const action = chat.kind === 'group' ? 'send_group_msg' : 'send_private_msg';
    const params =
      chat.kind === 'group'
        ? { group_id: Number(chat.id), message }
        : tempGroup
          ? { user_id: Number(chat.id), group_id: Number(tempGroup), message }
          : { user_id: Number(chat.id), message };
    try {
      await this.call(action, params);
    } catch (err) {
      const tail =
        chat.kind === 'group'
          ? `group_id=${chat.id}`
          : `user_id=${chat.id} group_id=${tempGroup || '(未带)'}`;
      this.logger.warn(`发消息失败 ${action}（${tail}）：${err.message}`);
      throw err;
    }
  }

  async loginInfo() {
    return this.call('get_login_info', {}, { timeoutMs: 8000 });
  }

  async groupList() {
    return this.call('get_group_list', {}, { timeoutMs: 15000 });
  }
}

/** 把 OneBot 事件规整成内部结构 */
export function normalizeEvent(raw, selfId) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.post_type !== 'message' && raw.post_type !== 'message_sent') return null;

  const self = String(selfId || raw.self_id || '');
  const messageType = raw.message_type;
  const userId = String(raw.user_id ?? '');
  const groupId = messageType === 'group' ? String(raw.group_id ?? '') : null;
  // 群临时会话：message_type 是 private，但带来源群。回话时必须把这个群号带上，否则 QQ 会当成陌生人拒绝
  const tempGroup =
    messageType === 'private' && raw.sub_type === 'group' && raw.group_id
      ? String(raw.group_id)
      : null;

  return {
    postType: raw.post_type,
    messageType,
    selfId: self,
    userId,
    groupId,
    messageId: raw.message_id != null ? String(raw.message_id) : null,
    rawMessage: raw.message,
    time: Number(raw.time) || Math.floor(Date.now() / 1000),
    sender: {
      nickname: raw.sender?.nickname || '',
      card: raw.sender?.card || '',
      role: raw.sender?.role || '',
    },
    chat: groupId
      ? { kind: 'group', id: groupId }
      : {
          kind: 'private',
          id: userId,
          tempGroup,
          temp: messageType === 'private' && raw.sub_type === 'group',
        },
    subType: raw.sub_type || '',
  };
}
