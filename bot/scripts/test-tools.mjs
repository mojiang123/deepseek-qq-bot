import { runTool } from '../src/tools.js';

const cases = [
  ['look_weather', { city: '上海' }],
  ['look_up', { q: 'DeepSeek 新模型 发布时间' }],
  ['look_news', {}],
  ['look_news', { topic: '英伟达' }],
  ['look_quote', { symbol: '上证指数' }],
  ['look_quote', { symbol: '600519' }],
  ['look_fx', { from: '美元', to: '人民币', amount: 100 }],
  ['look_calc', { expr: '(128*3+56)/7' }],
  ['open_page', { url: 'https://example.com' }],
];

for (const [name, args] of cases) {
  const t = Date.now();
  const out = await runTool(name, args, { logger: { info() {}, warn() {} } });
  console.log(`\n=== ${name} ${JSON.stringify(args)} (${Date.now() - t}ms)\n${out}`);
}
