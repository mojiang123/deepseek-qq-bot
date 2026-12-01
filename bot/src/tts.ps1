param(
  [Parameter(Mandatory=$true)][string]$TextFile,
  [Parameter(Mandatory=$true)][string]$OutWav,
  [string]$VoiceMatch = 'Huihui',
  [int]$Rate = 0
)
$ErrorActionPreference = 'Stop'
$v = New-Object -ComObject SAPI.SpVoice
$voices = $v.GetVoices()
for ($i = 0; $i -lt $voices.Count; $i++) {
  if ($voices.Item($i).GetDescription() -match $VoiceMatch) { $v.Voice = $voices.Item($i); break }
}
$fs = New-Object -ComObject SAPI.SpFileStream
$fs.Format.Type = 22
$fs.Open($OutWav, 3)
$v.AudioOutputStream = $fs
$v.Rate = $Rate
$text = [System.IO.File]::ReadAllText($TextFile, [System.Text.Encoding]::UTF8)
[void]$v.Speak($text)
$fs.Close()
