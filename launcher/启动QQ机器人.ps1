# QQBot 一键启动
# 真正的启动逻辑只在 启动QQ机器人.cmd 里，这里转调它，免得两套路径/密码各写一份。

$cmd = Join-Path $PSScriptRoot '启动QQ机器人.cmd'
if (-not (Test-Path -LiteralPath $cmd)) {
    Write-Host "[X] 找不到 $cmd" -ForegroundColor Red
    exit 1
}

$env:QQBOT_NOPAUSE = '1'
Write-Host '[*] 转调 启动QQ机器人.cmd ...' -ForegroundColor Gray
& cmd.exe /c "`"$cmd`""
exit $LASTEXITCODE