/** 图片下载：把 QQ 图片链接转成 base64 data URL，供多模态模型使用 */

const MAX_BYTES = 20 * 1024 * 1024;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';

function mimeFromBytes(buf) {
  if (!buf || buf.length < 4) return 'image/jpeg';
  const b = buf;
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46) return 'image/webp';
  return 'image/jpeg';
}

/** 从图片字节里读出宽高，读不出来返回 null（只做判断用，不追求全格式） */
export function dimensionsOf(buf) {
  try {
    if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i += 1;
          continue;
        }
        const marker = buf[i + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          i += 2;
          continue;
        }
        const len = buf.readUInt16BE(i + 2);
        if (len < 2) return null;
        const isSof =
          marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        i += 2 + len;
      }
      return null;
    }
    if (buf.length > 30 && buf[0] === 0x52 && buf[8] === 0x57 && buf[9] === 0x45) {
      const kind = buf.toString('ascii', 12, 16);
      if (kind === 'VP8X') {
        return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      }
      if (kind === 'VP8 ') {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      }
      if (kind === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
    }
  } catch {
    /* 读不出来就算了 */
  }
  return null;
}

/** 把 QQ 的图片链接改成原图链接；已经是原图、或改不了，返回 null */
export function qqOriginalUrl(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === 'multimedia.nt.qq.com.cn') {
      // spec=0 是原图，其它值是 QQ 给的压缩规格
      if (u.searchParams.get('spec') !== '0') {
        u.searchParams.set('spec', '0');
        return u.toString();
      }
      return null;
    }
    if (host === 'gchat.qpic.cn') {
      // 老链接加 is_origin=1 取原图
      if (!u.searchParams.has('is_origin')) {
        u.searchParams.set('is_origin', '1');
        return u.toString();
      }
      return null;
    }
    return null;
  } catch {
    return null;
  }
}

/** 抓图片字节 */
export async function fetchImageBytes(url, { timeoutMs = 20000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        // QQ 的图片 CDN 对来源比较敏感，伪装一下
        'User-Agent': UA,
        Referer: 'https://q.qq.com/',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len && len > MAX_BYTES) throw new Error('图片太大');

    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new Error('图片内容为空');
    if (buf.length > MAX_BYTES) throw new Error('图片太大');
    return buf;
  } catch (err) {
    throw new Error(err.name === 'AbortError' ? '下载超时' : err.message);
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadAsDataUrl(url, { timeoutMs = 20000 } = {}) {
  const buf = await fetchImageBytes(url, { timeoutMs });
  return `data:${mimeFromBytes(buf)};base64,${buf.toString('base64')}`;
}

/**
 * 先按原图链接抓一次，抓不到再退回协议端给的链接。
 * 返回来的是实际用了哪个地址、多少字节、多大尺寸，方便日志核对。
 */
export async function downloadBestAsDataUrl(url, { timeoutMs = 20000 } = {}) {
  const original = qqOriginalUrl(url);
  if (original) {
    try {
      const buf = await fetchImageBytes(original, { timeoutMs });
      const dims = dimensionsOf(buf);
      if (!dims || dims.width < 1) throw new Error('原图不是有效图片');
      return {
        dataUrl: `data:${mimeFromBytes(buf)};base64,${buf.toString('base64')}`,
        bytes: buf.length,
        dims,
        upgraded: true,
        usedUrl: original,
      };
    } catch {
      // 原图拿不到就退回原链接
    }
  }
  const buf = await fetchImageBytes(url, { timeoutMs });
  return {
    dataUrl: `data:${mimeFromBytes(buf)};base64,${buf.toString('base64')}`,
    bytes: buf.length,
    dims: dimensionsOf(buf),
    upgraded: false,
    usedUrl: url,
  };
}
