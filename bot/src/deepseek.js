/** DeepSeek 客户端：OpenAI 兼容的 /chat/completions，支持图片输入与深度思考 */

export class DeepSeekError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DeepSeekError';
  }
}

/** 模型偶尔会把内部工具标记写成正文，这种不能漏到群里 */
function cleanReply(text) {
  let s = String(text || '');
  const cut = s.search(/<[｜|]/);
  if (cut >= 0) s = s.slice(0, cut);
  s = s.replace(/<[｜|][\s\S]*?>/g, '');
  return s.trim();
}

export class DeepSeekClient {
  constructor({ apiBase, apiKey, model, maxTokens, temperature, thinking, timeoutMs, logger }) {
    this.apiBase = String(apiBase || 'https://api.deepseek.com').replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.model = model;
    this.maxTokens = maxTokens;
    this.temperature = temperature;
    this.thinking = thinking;
    this.timeoutMs = timeoutMs;
    this.logger = logger;
  }

  /**
   * 一次请求。
   * 返回里同时带上 reasoning，但只供内部判断用，绝不上抛成"回答"。
   */
  async request(messages, opts, thinking) {
    const baseMax = opts.maxTokens ?? this.maxTokens;
    // 思考本身要吃掉 completion 预算，不抬上限的话 content 会是空的
    const maxTokens = thinking ? Math.max(baseMax, 1600) : baseMax;

    const body = {
      model: opts.model || this.model,
      messages,
      max_tokens: maxTokens,
      temperature:
        opts.temperature === undefined || opts.temperature === null
          ? this.temperature
          : opts.temperature,
      stream: false,
      thinking: { type: thinking ? 'enabled' : 'disabled' },
    };
    if (opts.tools && opts.tools.length) {
      body.tools = opts.tools;
      body.tool_choice = opts.toolChoice || 'auto';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? this.timeoutMs);
    const startedAt = Date.now();
    let res;
    let text = '';
    try {
      res = await fetch(`${this.apiBase}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      // body 也要在读超时保护之内，否则半开连接会让这次调用永远不返回
      text = await res.text();
    } catch (err) {
      throw new DeepSeekError(
        err.name === 'AbortError' ? '请求 DeepSeek 超时' : `请求 DeepSeek 失败：${err.message}`,
      );
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      throw new DeepSeekError(`DeepSeek 返回 HTTP ${res.status}：${text.slice(0, 300)}`);
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new DeepSeekError(`DeepSeek 返回无法解析：${text.slice(0, 200)}`);
    }

    const choice = data.choices?.[0];
    const content = String(choice?.message?.content ?? '').trim();
    const reasoning = String(choice?.message?.reasoning_content ?? '');
    const usage = data.usage || {};
    const latencyMs = Date.now() - startedAt;
    const reasoningTokens = usage.completion_tokens_details?.reasoning_tokens ?? 0;

    this.logger.info(
      `LLM 完成 model=${body.model} 耗时=${latencyMs}ms prompt=${usage.prompt_tokens ?? '?'} ` +
        `completion=${usage.completion_tokens ?? '?'} 思考=${reasoningTokens}t thinking=${
          thinking ? 'on' : 'off'
        } ${content ? '' : '（正文为空）'}`,
    );

    return {
      content,
      reasoning,
      toolCalls: choice?.message?.tool_calls || null,
      finishReason: choice?.finish_reason || '',
      latencyMs,
      usage,
    };
  }

  /** 带工具的对话：模型说要去看，就替它去看，再让它接着说；最多翻三轮 */
  async chatWithTools(messages, opts) {
    const history = messages.slice();
    const maxRounds = Math.max(1, Math.min(4, opts.maxToolRounds ?? 3));
    const wantThinking = opts.thinking === false ? false : opts.thinking === true || this.thinking === true;
    const startedAt = Date.now();
    const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    let usedRounds = 0;
    let thinking = ''; // 每一轮的思考都攒着，最后一起交给调用方存档

    for (let round = 0; round <= maxRounds; round += 1) {
      // 最后一轮不再让它翻，但工具定义还留着，只是禁调——直接删掉它会开始写伪调用语法
      const allowTools = round < maxRounds;
      const res = await this.request(
        history,
        allowTools ? opts : { ...opts, toolChoice: 'none' },
        wantThinking,
      );
      usage.prompt_tokens += res.usage.prompt_tokens || 0;
      usage.completion_tokens += res.usage.completion_tokens || 0;
      usage.total_tokens += res.usage.total_tokens || 0;
      if (res.reasoning) thinking += (thinking ? '\n\n' : '') + res.reasoning;

      const calls = res.toolCalls || [];
      if (calls.length && allowTools && typeof opts.execute === 'function') {
        usedRounds += 1;
        history.push({
          role: 'assistant',
          content: res.content || '',
          tool_calls: calls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.function?.name || '', arguments: c.function?.arguments || '{}' },
          })),
        });
        for (const call of calls) {
          let args = {};
          try {
            args = JSON.parse(call.function?.arguments || '{}');
          } catch {
            args = {};
          }
          let output;
          try {
            output = await opts.execute(call.function?.name || '', args);
          } catch (err) {
            output = `这一眼没看成：${err.message}`;
          }
          history.push({
            role: 'tool',
            tool_call_id: call.id,
            content: String(output ?? '（什么都没看到）').slice(0, 2600),
          });
        }
        continue;
      }

      if (res.content) {
        return {
          content: cleanReply(res.content),
          latencyMs: Date.now() - startedAt,
          usage,
          toolRounds: usedRounds,
          reasoning: thinking,
        };
      }
      if (wantThinking && res.reasoning) {
        this.logger.warn('深度思考占满 token，正文为空，回退普通模式重试一次');
        const second = await this.request(history, { ...opts, toolChoice: 'none' }, false);
        if (second.content) {
          return {
            content: cleanReply(second.content),
            latencyMs: Date.now() - startedAt,
            usage,
            toolRounds: usedRounds,
            reasoning: thinking,
          };
        }
      }
      return {
        content: '',
        latencyMs: Date.now() - startedAt,
        usage,
        toolRounds: usedRounds,
        reasoning: thinking,
      };
    }

    return {
      content: '',
      latencyMs: Date.now() - startedAt,
      usage,
      toolRounds: usedRounds,
      reasoning: thinking,
    };
  }

  async chat(messages, opts = {}) {
    if (opts.tools && opts.tools.length && typeof opts.execute === 'function') {
      return this.chatWithTools(messages, opts);
    }
    const wantThinking = opts.thinking === false ? false : opts.thinking === true || this.thinking === true;
    const first = await this.request(messages, opts, wantThinking);

    // 思考内容只用来判断"是不是被吃光了预算"，永远不拼进回答
    if (first.content) {
      return {
        content: cleanReply(first.content),
        latencyMs: first.latencyMs,
        usage: first.usage,
        reasoning: first.reasoning || '',
      };
    }
    if (wantThinking && first.reasoning) {
      this.logger.warn('深度思考占满 token，正文为空，回退普通模式重试一次');
      const second = await this.request(messages, opts, false);
      if (second.content) {
        return {
          content: cleanReply(second.content),
          latencyMs: second.latencyMs,
          usage: second.usage,
          reasoning: first.reasoning || '',
        };
      }
    }
    throw new DeepSeekError('模型返回了空内容（可能被 thinking 吃掉，检查 thinking 配置）');
  }
}
