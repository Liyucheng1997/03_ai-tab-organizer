# 打包成可上传 Chrome 应用商店 / 分发的 zip，输出到 dist/
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$version = (Get-Content (Join-Path $root 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$zip = Join-Path $dist "guiye-v$version.zip"
# 只打包运行需要的文件
Compress-Archive -Path (Join-Path $root 'manifest.json'), (Join-Path $root 'icons'), (Join-Path $root 'src') -DestinationPath $zip -Force
Write-Host "Packed: $zip"
