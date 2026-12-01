import { VOICES, resolveVoice, listVoices, voiceLine } from '../src/voices.js';

console.log('总条数:', VOICES.length);
const cases = ['温柔小雅', '清新女声', '高冷御姐', '视频配音', '6', 'zh_female_qingxinnvsheng_uranus_bigtts', '小', '不存在的音色'];
for (const c of cases) {
  const r = resolveVoice(c);
  console.log(JSON.stringify(c), '->', r.how || 'miss', r.matches.length, r.matches.slice(0, 2).map(([n, id]) => `${n}:${id}`).join(' | '));
}
const fem = listVoices('女', 20);
const male = listVoices('男', 20);
console.log('筛女:', fem.total, '筛男:', male.total);
console.log('列表前3:\n' + listVoices('', 3).items.map(voiceLine).join('\n'));
