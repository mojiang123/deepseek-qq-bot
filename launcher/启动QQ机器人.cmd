@echo off
chcp 936 >nul
setlocal enabledelayedexpansion
title QQ-DS ����
cd /d "%~dp0"

set "APP=%~dp0snowluma\app"
set "NODE=%~dp0snowluma\app\node.exe"
set "BOT=%~dp0bot"
set "PATH=%APP%;%SystemRoot%\System32;%SystemRoot%;%PATH%"

echo ============================================
echo    QQ-DS ����
echo ============================================
echo.

if not exist "%NODE%" (
  echo [����] �Ҳ��� node��%NODE%
  goto :end
)
if not exist "%BOT%\src\bot.js" (
  echo [����] �Ҳ��������˳���%BOT%\src\bot.js
  goto :end
)

call :checkPort 5099
if "!PORTBUSY!"=="1" (
  echo [����] SnowLuma ��������
) else (
  echo [����] SnowLuma Э��� ...
  if exist "%~dp0snowluma\run.log" move /y "%~dp0snowluma\run.log" "%~dp0snowluma\run.log.prev" >nul 2>&1
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%NODE%' -ArgumentList 'index.mjs' -WorkingDirectory '%APP%' -WindowStyle Hidden -RedirectStandardOutput '%~dp0snowluma\run.log' -RedirectStandardError '%~dp0snowluma\run.log.err'"
  ping -n 8 127.0.0.1 >nul
  call :checkPort 5099
  if "!PORTBUSY!"=="1" (
    echo [OK] SnowLuma ������
  ) else (
    echo [����] SnowLuma û������ȥ�� snowluma\run.log.err
  )
)
echo.

call :checkPort 8080
if "!PORTBUSY!"=="1" (
  echo [����] ��������������
) else (
  echo [����] ������ ...
  if not exist "%BOT%\logs" mkdir "%BOT%\logs"
  if exist "%BOT%\logs\run.log" move /y "%BOT%\logs\run.log" "%BOT%\logs\run.log.prev" >nul 2>&1
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%NODE%' -ArgumentList 'src\bot.js' -WorkingDirectory '%BOT%' -WindowStyle Hidden -RedirectStandardOutput '%BOT%\logs\run.log' -RedirectStandardError '%BOT%\logs\run.log.err'"
  ping -n 6 127.0.0.1 >nul
  call :checkPort 8080
  if "!PORTBUSY!"=="1" (
    echo [OK] ������������
  ) else (
    echo [����] ������û������ȥ�� bot\logs\run.log.err
  )
)

call :startGuard

echo.
echo --------------------------------------------
echo   ����ַ   http://127.0.0.1:5099
echo   �������   <WEBUI_PASSWORD>
echo   QQ û���ߣ�������������ע�롹����һ�Ρ����ء�
echo --------------------------------------------
goto :end

:startGuard
set "GPID="
if exist "%~dp0guard.pid" set /p GPID=<"%~dp0guard.pid"
if defined GPID (
  tasklist /fi "PID eq !GPID!" /fo csv /nh 2>nul | findstr /i "node.exe" >nul
  if !errorlevel!==0 (
    echo [����] �ػ���������   PID !GPID!
    goto :eof
  )
)
echo [����] �ػ����� ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%NODE%' -ArgumentList '%~dp0guard.cjs' -WorkingDirectory '%~dp0' -WindowStyle Hidden"
ping -n 3 127.0.0.1 >nul
echo [OK] �ػ�������
goto :eof

:checkPort
set "PORTBUSY=0"
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%~1 " ^| findstr "LISTENING"') do set "PORTBUSY=1"
goto :eof

:end
echo.
if /i not "%QQBOT_NOPAUSE%"=="1" pause
endlocal
