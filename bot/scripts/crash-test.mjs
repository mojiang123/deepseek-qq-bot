import { writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { MindEngine } from '../src/mind/mind.js';
const config = loadConfig();
const logger = { info: (m) => console.log('  [info] ' + m), warn: (m) => console.log('  [warn] ' + m), error: () => {} };
const tmp = 'D:\\QQBot\\bot\\tmp-mindtest';
if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });

console.log('1) 写一条真实记忆');
const m1 = new MindEngine({ root: tmp, config, logger });
m1.commit('p:10001', { notes: ['[[记]] 他明天要去修手机'] }, { who: '他', uid: '10001' });
m1.autoNote('g:20002', { who: '甲', uid: '10002', text: '我答应帮阿杰查显卡' });
console.log('   快照里 notes：' + m1.scope('p:10001').notes.length + ' / ' + m1.scope('g:20002').notes.length);
console.log('   日志文件：' + readFileSync(join(tmp,'data/mind/notes/p_10001.jsonl'),'utf8').trim());

console.log('\n2) 模拟断电：快照被清空（只剩上次的空文件）');
writeFileSync(join(tmp,'data/mind/index/state.json'), '{"scopes":{}}', 'utf8');
const m2 = new MindEngine({ root: tmp, config, logger });
console.log('   重启后 notes：' + m2.scope('p:10001').notes.length + ' 条 /' + m2.scope('g:20002').notes.length + ' 条');
console.log('   内容：' + JSON.stringify(m2.scope('p:10001').notes.map(n=>n.txt)));

console.log('\n3) 模拟断电时最后一行写坏（半截 JSON）');
const p = join(tmp,'data/mind/notes/p_10001.jsonl');
writeFileSync(p, readFileSync(p,'utf8') + '{"t":"2026-11-29","op":"add","no', 'utf8');
const m3 = new MindEngine({ root: tmp, config, logger });
console.log('   能否启动：是，notes=' + m3.scope('p:10001').notes.length + ' 条');

console.log('\n4) 删除后重启，不该复活');
m3.forget('p:10001', '修手机');
console.log('   删除后：' + m3.scope('p:10001').notes.length + ' 条');
writeFileSync(join(tmp,'data/mind/index/state.json'), '{"scopes":{}}', 'utf8');
const m4 = new MindEngine({ root: tmp, config, logger });
console.log('   重启后：' + m4.scope('p:10001').notes.length + ' 条（应为 0）');

rmSync(tmp, { recursive: true, force: true });
console.log('\n测试目录已清理');
