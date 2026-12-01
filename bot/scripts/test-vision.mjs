// 看图冒烟：用法 node scripts/test-vision.mjs [图片路径]
// 不给路径就用脚本目录里的 tmp-ref.png；再没有就把一张 1x1 的红点图临时生成出来，
// 至少能验证“图片消息能不能送到模型、模型敢不敢回话”，不至于一跑就 ENOENT。
import { DeepSeekClient } from '../src/deepseek.js';
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs';
import { fileURLToPath } from 'url';

const cfg = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const logger = { info() {}, warn() {}, error() {} };
const llm = new DeepSeekClient({ ...cfg.deepseek, logger });

function tinyPng() {
  // 8x8 纯红 PNG（标准最小块结构，直接拼字节，省得依赖画图库）
  const b64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAF0lEQVQoz2P8z8Dwn4EIwESM4v8P' +
    'DEwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAw' +
    'MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAAAA' +
    'AElFTkSuQmCC';
  return Buffer.from(b64, 'base64');
}

let buf;
let tmp = '';
const arg = process.argv[2];
if (arg) {
  buf = readFileSync(arg);
} else {
  const ref = fileURLToPath(new URL('./tmp-ref.png', import.meta.url));
  if (existsSync(ref)) {
    buf = readFileSync(ref);
  } else {
    tmp = fileURLToPath(new URL('./tmp-ref-auto.png', import.meta.url));
    buf = tinyPng();
    writeFileSync(tmp, buf);
    console.log('没找到 tmp-ref.png，已临时生成一张 8x8 红图用于冒烟');
  }
}

const dataUrl = `data:image/png;base64,${buf.toString('base64')}`;
try {
  const r = await llm.chat(
    [
      { role: 'system', content: '你看得到图。用一两句人话说图里是什么，别说“我无法查看图片”。' },
      {
        role: 'user',
        content: [
          { type: 'text', text: '这图里是什么？' },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
    { maxTokens: 200 },
  );
  console.log('回复:', typeof r === 'string' ? r : JSON.stringify(r));
} finally {
  if (tmp) {
    try {
      unlinkSync(tmp);
    } catch {}
  }
}
