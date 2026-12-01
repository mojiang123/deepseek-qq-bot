# QQBot 一键关停
# 真正的关停逻辑只在 关停QQ机器人.cmd 里，这里转调它，免得两套路径/正则各写一份。

$cmd = Join-Path $PSScriptRoot '关停QQ机器人.cmd'
if (-not (Test-Path -LiteralPath $cmd)) {
    Write-Host "[X] 找不到 $cmd" -ForegroundColor Red
    exit 1
}

Write-Host '[*] 转调 关停QQ机器人.cmd ...' -ForegroundColor Gray
$env:QQBOT_NOPAUSE = '1'
& cmd.exe /c "`"$cmd`""
exit $LASTEXITCODE