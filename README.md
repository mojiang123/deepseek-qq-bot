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

## 跑起来

1. 装 Node 24（项目里用到 `node:sqlite`）
2. 在 `bot\` 下 `npm install`
3. 复制 `bot\config.example.json` 为 `bot\config.json`，填自己的 key
4. 准备一个 OneBot v11 协议端（原作者用的是 SnowLuma），把事件上报到 `http://127.0.0.1:8080/onebot`，HTTP API 端口默认 `3000`
5. 在 `bot\` 目录执行 `node src/bot.js`

必需：DeepSeek API Key。
可选：火山语音 AppID / Access Token（语音合成、语音识别、唱歌）、方舟 Key（画图）、搜索接口 Key。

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
