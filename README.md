# QQ 数字人「心」· 源码整理

> 项目发起人：纪宇念　｜　作者：豆包工作

把 DeepSeek 和一个 QQ 协议端接起来，让一个小号能聊天、记事、发语音、唱歌、画图、写文档。
这份副本只留代码和设计文档，运行数据全部剔除。

## 目录

```
QQBot-源码\
  README.md
  bot\                    机器人本体
    src\                  代码
      mind\               记忆系统（流水 / 账本 / 人档 / 自主发言）
      selfmade\           她自己写的小函数（示例）
    scripts\              手动调试脚本
    docs\                 设计说明（记忆互通、群里认人、文档区、自写功能）
    package.json
    config.example.json   配置模板：复制成 config.json，填上自己的 key
  launcher\               启动 / 关停 / 守护
  docs\                   项目说明、记忆设计、配置说明、免责声明
```

配置怎么填、每个字段什么意思、要哪些 key，全在 **`docs\配置说明.md`** 里。
开始之前请先看 **`docs\免责声明.md`** —— 用第三方协议端登录 QQ 有封号风险，务必先看清楚再用小号试。

## 剔除掉的东西

- `bot\data`：记忆、人档、会话上下文、相册、她写的文档、语音产物
- `bot\logs`：运行日志、语音/思考/文档流水
- `snowluma\`：第三方协议端程序和它的登录数据
- `node_modules`、`config.json`、各类 `.bak` / `.log` / `.pid`
- 所有 QQ 号、群号、API Key、WebUI 密码，已替换成占位符：`10001` / `10002`、`30001`–`30004`、`<YOUR_VOLC_APPID>`、`<YOUR_VOLC_ACCESS_TOKEN>`、`sk-REPLACE_WITH_YOUR_DEEPSEEK_KEY` 等

## 环境要求

- **Windows 10 / 11**。`launcher\` 里的启停脚本是 `.cmd` + `.ps1`，换系统要自己接。
- **Node.js 24**。代码用了 `node:sqlite`，版本低了会直接报 `Cannot find module 'node:sqlite'`。
- **ffmpeg**。语音条要转成 16k 宽带 amr 才能发出去，代码会自动去找 winget 装的 ffmpeg；没装就补一个：`winget install Gyan.FFmpeg`。
- **一个 OneBot v11 协议端**。原作者用的 SnowLuma（第三方，不是官方登录方式，封号风险先看 `docs\免责声明.md`）。事件上报地址 `http://127.0.0.1:8080/onebot`，HTTP API 端口 `3000`，这两个端口要和配置里对上。

## 跑起来

1. 装 Node 24（见上）
2. 在 `bot\` 下执行 `npm install`（只有 `silk-wasm` 一个依赖）
3. 复制 `bot\config.example.json` 为 `bot\config.json`，填自己的 key（最少填 `deepseek.apiKey`）
4. 起协议端，确认它能往 `http://127.0.0.1:8080/onebot` 推事件、能接 `3000` 端口的 API
5. 在 `bot\` 目录执行 `node src/bot.js`

起来后看 `bot\logs\run.log`，正常会打印已连接；`run.err.log` 是 0 字节就说明没崩。

key 从哪来：

- **必需**：DeepSeek API Key（platform.deepseek.com → API Keys），填到 `deepseek.apiKey`
- **可选**：火山语音 AppID / Access Token（console.volcengine.com/speech，管语音合成、语音识别、唱歌）、方舟 Key（画图）、搜索接口 Key。不填只是这些功能不响应，不影响聊天。

## 懒得敲命令

`launcher\` 里是现成的：

- `启动QQ机器人.cmd` / `关停QQ机器人.cmd`：一键起停
- `看记忆.cmd` / `看思考.cmd`：直接打开记忆和思考的目录
- `guard.cjs`：掉线守护，进程没了自动拉起

## 常见毛病

- 启动报 `ECONNREFUSED`：协议端没开，或者上报地址 / 端口跟配置对不上
- 发消息 401：`onebotAccessToken` 和协议端设置不一致，两边都空或两边同值才行
- 语音发不出去：日志里有 ffmpeg 报错，就是没装 ffmpeg 或找不到路径
- 唱歌返回 403 `45000030`：火山「豆包音频生成模型」没开通正式版
- 群里只回 @、点歌不唱：设计如此，群里必须被 @ 才出声，开关见 `docs\配置说明.md`

## 功能一览

- 私聊 / 群聊，群里默认只有 @ 才回
- 记忆：人档、事件账本、承诺账本、遗忘衰减、群与私聊隔离、每日整理
- 语音：TTS 合成 16k amr 直接发语音条；「语音聊天」一次性模式；ASR 听懂对方语音
- 唱歌：音频生成模型出唱段；「唱首歌」自动真唱；群里只有被 @ 点歌才唱
- 看图识图、画图（方舟 seedream）、相册、写文档、闹钟、搜索、计算、她自己写函数
- 自主发言，23 点到 8 点静默

## 换机器注意

- 部分脚本里写死了 `D:\QQBot` 的绝对路径（读协议端消息库用的），换路径要改
- `config.example.json` 里的 `systemPrompt` 是原本的人设，想换人就改这段
