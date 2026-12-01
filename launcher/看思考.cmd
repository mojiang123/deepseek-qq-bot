@echo off
chcp 65001 >nul
cd /d "%~dp0bot"
set "PATH=D:\QQBot\snowluma\app;%PATH%"
echo.
echo   === 心 的思考过程（最近 5 次）===
echo.
node scripts\show-think.mjs 5 %1
echo.
pause
