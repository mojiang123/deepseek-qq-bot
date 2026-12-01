import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { MindStore } from './store.js';

const root = 'D:\\QQBot\\bot\\data\\mind\\_selftest';

function clean() {
  if (!existsSync(root)) return;
  try {
    execSync(`attrib -R "${root}\\raw\\*" /S`, { stdio: 'ignore' });
  } catch {}
  try {
    execSync(`attrib -R "${root}\\*.key"`, { stdio: 'ignore' });
  } catch {}
  rmSync(root, { recursive: true, force: true });
}

clean();
const s = new MindStore({ root });
const date = '2026-11-01';

s.append({ k: 'person', who: '老张', txt: '爱吹牛，店在城南' }, date);
s.append({ k: 'event', who: '阿杰', txt: '周六去吃火锅，喝多了' }, date);
s.append({ k: 'promise', who: '我', txt: '答应帮阿杰查显卡' }, date);

let v = s.verify(date);
console.log(`1) 写完三条 → 校验 ${v.ok ? 'OK' : '失败'}（${v.count} 条）`);

const seal = s.seal(date);
v = s.verify(date);
console.log(`2) 封盘（${seal.count} 条）→ 校验 ${v.ok ? 'OK' : '失败'}，封盘时间 ${seal.sealedAt}`);

let readonly = false;
try {
  execSync(`cmd /c echo x >> "${s.rawPath(date)}"`, { stdio: 'ignore' });
} catch {
  readonly = true;
}
console.log(`3) 只读保护 → ${readonly ? '生效（追加被系统拒绝）' : '未生效'}`);

try {
  execSync(`attrib -R "${s.rawPath(date)}"`, { stdio: 'ignore' });
} catch {}
const lines = readFileSync(s.rawPath(date), 'utf8').split(/\r?\n/).filter(Boolean);
const second = JSON.parse(lines[1]);
second.txt = '周六去吃火锅，喝了三杯就倒了';
lines[1] = JSON.stringify(second);
writeFileSync(s.rawPath(date), `${lines.join('\n')}\n`, 'utf8');

v = s.verify(date);
console.log(`4) 手工篡改第 2 行 → ok=${v.ok} 第${v.badAt}行 原因：${v.reason}`);

try {
  s.append({ k: 'event', txt: '封盘后再写一条' }, date);
  console.log('5) 封盘后追加 → 异常：没拦住');
} catch (err) {
  console.log(`5) 封盘后追加 → 已拒绝：${err.message}`);
}

const all = s.verifyAll();
console.log(`6) 全量扫描 → 坏掉的日期 ${all.length} 个`);

clean();
console.log('7) 测试目录已清理');
