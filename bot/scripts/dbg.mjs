import { writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { MindEngine } from '../src/mind/mind.js';
const config = loadConfig();
const logger = { info: (m)=>console.log('[info] '+m), warn:(m)=>console.log('[warn] '+m), error:()=>{} };
const tmp = 'D:\\QQBot\\bot\\tmp-mt2';
if (existsSync(tmp)) rmSync(tmp,{recursive:true,force:true});

const m1 = new MindEngine({ root: tmp, config, logger });
m1.commit('p:10001', { notes: ['他明天要去修手机'] }, { who:'他', uid:'10001' });
console.log('写入后文件：\n' + readFileSync(join(tmp,'data/mind/notes/p_10001.jsonl'),'utf8'));

m1.forget('p:10001', '修手机');
console.log('forget 后文件：\n' + readFileSync(join(tmp,'data/mind/notes/p_10001.jsonl'),'utf8'));

writeFileSync(join(tmp,'data/mind/index/state.json'), '{"scopes":{}}', 'utf8');
const m2 = new MindEngine({ root: tmp, config, logger });
console.log('重启后 notes=' + m2.scope('p:10001').notes.length);
rmSync(tmp,{recursive:true,force:true});
