@echo off
chcp 65001 >nul
title 心 · 记忆
set PATH=D:\QQBot\snowluma\app;%PATH%
node "D:\QQBot\bot\scripts\show-memory.mjs" "D:\QQBot\bot"
echo.
pause
