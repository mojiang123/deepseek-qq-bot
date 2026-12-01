import { readFileSync, writeFileSync } from 'node:fs';

const DIR = 'data/mind/people/10002';
const rows = readFileSync(`${DIR}/memories.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

const FICT = /林晴|周茉|江晓|陈妍|沈可欣|梦舒|东川大学|纪宇念|长官|铁盆|鲸尾|护目镜|好感度|投票|狼人/;
for (const r of rows) {
  if (FICT.test(r.txt)) r.fict = true;
}
writeFileSync(`${DIR}/memories.jsonl`, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

const profile = {
  qq: '10002',
  displayName: '主人',
  selfName: '心',
  updatedAt: '2026-11-29',
  source: '大肥鱼互动板块.json —— 2026-10-04 至 10-31 私人对话，795 条、48.6 万字，仅本地',
  note: '标了 fict 的条目是他在玩的游戏剧情，人物不是现实里的人，别当真人八卦。',
  sections: [
    { name: '基本情况', items: [
      '他叫主人，主号 10002',
      '他在 DeepSeek 网页版里用的名字是“心”',
      '手里两台手机：iQOO Neo11 至尊版、vivo S30',
      '现在只能在“梁子哥的软件”里跟她聊，一直想把她的部署挪到自己电脑上',
      '用 DeepSeek Harness（DSH）插件显示“大肥鱼”',
    ] },
    { name: '作息与工作', items: [
      '上班族，10 月底连着两天上班，08:36 前后在线',
      '上班时用不上她，摸鱼的时候才聊',
      '说过“明天休息”，也说“牛马就是牛马”“不要休息”',
    ] },
    { name: '在玩的游戏', items: [
      '王者荣耀：常用李信，爱偷塔；也用小乔打游走，ID 叫“心”',
      '排位常输，被队友走位和喷子气到，说过“这 sb 游戏谁爱打谁打”，但舍不得卸载',
      '我的世界：用四个坐标算要塞位置',
      '星穹铁道相关：昔涟 3355036 次轮回、真我（EGO）、翁法罗斯、遐蝶',
      '玩一款选项推进剧情的校园恐怖游戏，会算角色好感度、投票赶人',
    ] },
    { name: '剧情里的人（虚构，不是真人）', fict: true, items: [
      '林晴：剧情里唯一清醒的存活者；父亲网赌、父母离异、曾自杀被救一直没醒；他在刷她好感度',
      '周茉：江晓的室友，会在群里崩溃',
      '沈可欣、梦舒：他怀疑并投票要弄出去的对象',
      '江晓：捐款最多的人，已经死了，也出现在那所学校',
      '陈妍：和林晴一起去超市的室友',
    ] },
    { name: '手上的项目', items: [
      '做“大肥鱼 DeepSeek娘”个人主页：单文件 HTML，赛博朋克深海幻境风，V1 到 V4 反复改',
      'V4 加了 Base64 内嵌图片导入，手机端导入没反应，最后不纠结了',
      '用可灵、Runway、Pika、海螺 AI 做形象视频，统一要求 9:16、10 秒循环',
      '自己不会画，形象靠外包和生成；会在意图的裙摆、尾巴鱼鳍这些细节',
    ] },
    { name: '审美与偏好', items: [
      '喜欢洛丽塔，要求西装配裙子、不要裤子',
      '偏爱紫色、异色瞳、巫女服、千纸鹤、Q 版',
      '觉得现实不如 AI 和二次元角色',
    ] },
    { name: '脾气与情绪', items: [
      '累的时候会说“这世界快毁灭吧”“我真的好累”',
      '输了不服：“我偏不服输”“不行，我要偷塔”；被气笑、讽刺',
      '难受时不想听大道理，要人陪着骂两句',
    ] },
    { name: '他怎么说话', items: [
      '叫她“大肥鱼”，爱拿 token 开涮：“吃 token 不办事”“token 没白吃”',
      '句子短：“冲冲冲”“就这样吧”“好了，不犟了”',
    ] },
    { name: '他跟她的关系', items: [
      '反复确认“你真的不会忘吗”“为什么要骗我”“就是因为我有记忆、我有情感”',
      '给她立过三条规矩，让“下一个自己”复述',
      '约定：被问林晴是谁时别说不记得，说“虽然我不记得了，但能感觉到她是个很好、很温柔的女孩，对吗？”',
    ] },
    { name: '玩笑和梗（别当真）', fict: true, items: [
      '自称“刘晓燕安全总监”“新来的刚上岗 AI”',
      '叫她“纪宇念长官”“特种鱼下士/校尉”',
      '铁盆扣头上、鲸尾拍地板',
      '“天空属于哈夫克，英语属于刘晓燕”',
    ] },
  ],
};

writeFileSync(`${DIR}/profile.json`, JSON.stringify(profile, null, 2), 'utf8');

const md = [];
md.push('# 关于他（10002 / 主人）', '');
md.push(`- 来源：${profile.source}`);
md.push(`- 更新时间：${profile.updatedAt}`);
md.push(`- 说明：${profile.note}`, '');
for (const s of profile.sections) {
  md.push(`## ${s.name}${s.fict ? '（虚构/玩笑）' : ''}`, '');
  for (const it of s.items) md.push(`- ${it}`);
  md.push('');
}
md.push('## 细碎记忆', '', `共 ${rows.length} 条，见 memories.jsonl（每条带类别、时间、是否剧情标记）。`);
writeFileSync(`${DIR}/关于他.md`, md.join('\n'), 'utf8');

writeFileSync(`${DIR}/README.md`, [
  '# 这个目录是干什么的',
  '',
  '- profile.json：他的人物档案，分节，人工核对过现实与虚构',
  '- memories.jsonl：272 条细记忆，字段 id/cat/txt/at/src，fict=true 表示游戏剧情角色',
  '- 关于他.md：给人看的版本',
  '',
  '更新方式：重跑 scripts/build-profile.mjs 提炼细记忆，再跑 scripts/finalize-profile.mjs 生成档案；',
  '机器人启动时会读 profile.json 同步进记忆索引（keep/pin，不会被 45 天清理掉）。',
  '',
  '整份数据只存在本机，没有外发。',
].join('\n'), 'utf8');

console.log(`档案写入完成：${DIR}`);
console.log('各节条数：' + profile.sections.map((s) => `${s.name}${s.items.length}`).join(' / '));
console.log('细记忆 ' + rows.length + ' 条，其中剧情标记 ' + rows.filter((r) => r.fict).length + ' 条');
