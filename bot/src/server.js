/** HTTP 事件接收端：协议端把 OneBot 事件 POST 到这里 */
import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** SnowLuma 发的是 HMAC-SHA1(secret, rawBody)，形如 sha1=xxxx */
function eventSignature(secret, rawBody) {
  return 'sha1=' + createHmac('sha1', secret).update(rawBody).digest('hex');
}

/**
 * 文件消息的原始结构存一份：协议端对文件元素的编码各版本不同，
 * 真出问题时只能拿原文对着看。只在疑似带文件时写，不刷屏。
 */
function probeFileEvent(json, body, logger) {
  try {
    const text = JSON.stringify(json || {});
    const looksFile = /"type":"file"/.test(text) || /CQ:file/.test(text) || /file_id/.test(text);
    if (!looksFile) return;
    const dir = join(process.cwd(), 'logs');
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      join(dir, 'file-probe.jsonl'),
      JSON.stringify({ at: new Date().toISOString(), body: body.slice(0, 8000) }) + '\n',
    );
    logger.info('[文件探针] 抓到一条带文件元素的事件，原文已存 logs/file-probe.jsonl');
  } catch (err) {
    logger.warn(`[文件探针] 写失败：${err.message}`);
  }
}

export function startEventServer({ host, port, path, secret, logger, onEvent }) {
  const server = createServer((req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain' }).end('method not allowed');
      return;
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== path) {
      res.writeHead(404).end('not found');
      return;
    }

    // 用 Buffer 攒原始字节：TCP 分块落在汉字中间也不会碎成 �
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      if (tooBig) return;
      size += chunk.length;
      if (size > 8 * 1024 * 1024) {
        tooBig = true;
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) return;
      const raw = Buffer.concat(chunks);

      // 校验放在读完 body 之后：签名是对报文体做的 HMAC，读不到 body 算不出来
      if (secret) {
        const sig = String(req.headers['x-signature'] || '');
        const auth = String(req.headers.authorization || '');
        const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
        const tokenHeader = String(req.headers['x-onebot-token'] || '');
        const expected = eventSignature(secret, raw);
        const ok =
          (sig && safeEqual(sig, expected)) ||
          (bearer && safeEqual(bearer, secret)) ||
          (tokenHeader && safeEqual(tokenHeader, secret));
        if (!ok) {
          logger.warn('事件签名校验失败，已拒绝');
          res.writeHead(401).end('unauthorized');
          return;
        }
      }

      let body = '';
      try {
        body = raw.toString('utf8');
      } catch {
        res.writeHead(400).end('bad body');
        return;
      }

      let json = null;
      try {
        json = JSON.parse(body);
      } catch {
        res.writeHead(400).end('bad json');
        return;
      }
      res.writeHead(204).end();
      probeFileEvent(json, body, logger);
      Promise.resolve()
        .then(() => onEvent(json))
        .catch((err) => logger.error('处理事件出错', err));
    });
  });

  server.on('error', (err) => {
    logger.error(`事件接口启动失败：${err.message}`);
    process.exit(1);
  });

  server.listen(port, host, () => {
    logger.info(`事件接口已监听：http://${host}:${port}${path}（绑定 ${host}）`);
    logger.info(
      `协议端「HTTP POST」填 ${host}:${port}${path}；密钥留空不校验，填了则需与协议端 access token 一致（按 HMAC-SHA1 签名）`,
    );
  });

  return server;
}
