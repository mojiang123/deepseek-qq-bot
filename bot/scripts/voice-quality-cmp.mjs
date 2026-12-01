import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { synthesize } from '../src/hervoice.js';

const exec = promisify(execFile);
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')).hervoice;
const FF = 'C:\\Users\\admin\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.1-full_build\\bin\\ffmpeg.exe';
const FP = FF.replace(/ffmpeg\.exe$/, 'ffprobe.exe');

const TEXT = '这样说话你听着亮不亮？我这边试了三种，你听听哪个更像正常人。';
const r = await synthesize(TEXT, cfg);
if (!r.ok) {
  console.log('合成失败', r.reason);
  process.exit(1);
}
const mp3 = r.path.replace(/\.amr$/, '.mp3');
const dir = path.dirname(r.path);
const base = path.basename(r.path).replace(/\.amr$/, '');

const wb = path.join(dir, `${base}-wb.amr`);
try {
  await exec(FF, ['-y', '-loglevel', 'error', '-i', mp3, '-ar', '16000', '-ac', '1', '-c:a', 'libvo_amrwbenc', '-b:a', '23.85k', wb], { timeout: 20000 });
} catch (e) {
  console.log('宽带转码失败', e.message.slice(0, 120));
}

const files = [mp3, r.path, fs.existsSync(wb) ? wb : null].filter((f) => f && fs.existsSync(f));
for (const f of files) {
  const { stdout } = await exec(FP, ['-hide_banner', '-show_entries', 'stream=codec_name,sample_rate,channels,bit_rate', '-of', 'default=noprint_wrappers=1', f]);
  console.log(`\n${path.basename(f)}  ${fs.statSync(f).size}B`);
  console.log(stdout.trim());
}
