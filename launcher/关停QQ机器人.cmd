@echo off
chcp 936 >nul
setlocal enabledelayedexpansion
title QQ-DS ��ͣ
cd /d "%~dp0"

echo ============================================
echo    QQ-DS ��ͣ
echo ============================================
echo.

call :killGuard
call :killPort 8080 "DeepSeek ������"
call :killPort 5099 "SnowLuma Э���"
call :sweep

echo.
echo ---- ��β��� ----
call :checkPort 8080
call :checkPort 5099
echo.
echo ˵����
echo   1. ��ͣ�� QQ ���ע��ģ���ʧЧ
echo   2. �´������㡸����QQ������.cmd������ȥ����һ�Ρ����ء�
echo.
goto :end

:killPort
set "KILLED=0"
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%~1 " ^| findstr "LISTENING"') do (
  tasklist /fi "PID eq %%a" /fo csv /nh 2>nul | findstr /i "node.exe" >nul
  if !errorlevel!==0 (
    taskkill /f /t /pid %%a >nul 2>&1
    if !errorlevel!==0 (
      echo [OK] ��ͣ %~2   PID %%a
    ) else (
      echo [��ʾ] %~2  PID %%a �Ѳ���
    )
    set "KILLED=1"
  ) else (
    echo [����] �˿� %~1 ���� node ����ռ��   PID %%a
  )
)
if "!KILLED!"=="0" echo [����] %~2 û������
goto :eof

:killGuard
if not exist "%~dp0guard.pid" goto :eof
set "GPID="
set /p GPID=<"%~dp0guard.pid"
if not defined GPID goto :eof
tasklist /fi "PID eq !GPID!" /fo csv /nh 2>nul | findstr /i "node.exe" >nul
if !errorlevel!==0 (
  taskkill /f /pid !GPID! >nul 2>&1
  if !errorlevel!==0 (
    echo [OK] ��ͣ �ػ�����   PID !GPID!
  ) else (
    echo [��ʾ] �ػ����� PID !GPID! �Ѳ���
  )
) else (
  echo [����] �ػ����� û������
)
del /q "%~dp0guard.pid" >nul 2>&1
goto :eof

:sweep
echo [��ɨ] �յ�����Ŀ������ node ���� ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*QQBot\snowluma*' -or $_.CommandLine -like '*QQBot\guard.cjs*' -or $_.CommandLine -like '*src\bot.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
goto :eof

:checkPort
set "PORTBUSY=0"
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%~1 " ^| findstr "LISTENING"') do set "PORTBUSY=1"
if "!PORTBUSY!"=="1" (
  echo [ռ��] �˿� %~1
) else (
  echo [����] �˿� %~1
)
goto :eof

:end
if /i not "%QQBOT_NOPAUSE%"=="1" pause
endlocal
