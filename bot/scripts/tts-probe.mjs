import tls from 'node:tls';
import crypto from 'node:crypto';

const host = 'speech.platform.bing.com';
const rid = crypto.randomUUID().replace(/-/g, '');
const key = Buffer.from(crypto.randomBytes(16)).toString('base64');
const path = `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&ConnectionId=${rid}`;

const headers = [
  `GET ${path} HTTP/1.1`,
  `Host: ${host}`,
  'Connection: Upgrade',
  'Upgrade: websocket',
  `Sec-WebSocket-Key: ${key}`,
  'Sec-WebSocket-Version: 13',
  'Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
  'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
  'Accept-Encoding: gzip, deflate, br',
  '',
  '',
].join('\r\n');

const sock = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false }, () => {
  sock.write(headers);
});
let buf = '';
sock.setEncoding('utf8');
sock.on('data', (d) => {
  buf += d;
  if (buf.includes('\r\n\r\n')) {
    console.log('=== 响应头 ===');
    console.log(buf.split('\r\n\r\n')[0]);
    sock.destroy();
    process.exit(0);
  }
});
sock.on('error', (e) => { console.log('TLS/连接错误', e.code || '', e.message); process.exit(1); });
setTimeout(() => { console.log('超时，已收：', buf.slice(0, 300)); process.exit(2); }, 12000);
