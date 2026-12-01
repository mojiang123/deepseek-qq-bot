// 手动整理一次：node scripts/tidy-memory.mjs
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeDossier } from '../src/mind/dossier.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'data', 'mind');
const statePath = join(root, 'index', 'state.json');

if (!existsSync(statePath)) {
  console.error('没有 state.json，先让机器人跑起来攒点记忆');
  process.exit(1);
}

const state = JSON.parse(readFileSync(statePath, 'utf8').replace(/^\uFEFF/, ''));
const result = writeDossier({ root, state });
console.log(`整理完成 → ${result.dir}（人 ${result.people} 个，群 ${result.groups} 个）`);
