# 打包公网部署包：web/ + web/kb/ + deploy/
# 用法：powershell -ExecutionPolicy Bypass -File deploy\pack.ps1
$ErrorActionPreference = "Stop"

$root  = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $PSScriptRoot ".stage"
$out   = Join-Path $PSScriptRoot "xinghuo-web.tar.gz"

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

# 1) web/
Copy-Item (Join-Path $root "web") (Join-Path $stage "web") -Recurse

# 2) 去掉本地调试产物
foreach ($junk in @("mock-deepseek.mjs", ".engine-store.json", ".playwright-mcp", "shot-desktop.png")) {
  $p = Join-Path (Join-Path $stage "web") $junk
  if (Test-Path $p) { Remove-Item $p -Recurse -Force }
}
# 本地调试脚本 / 单测不随部署包上线
Get-ChildItem (Join-Path $stage "web") -Filter "_*.mjs" -ErrorAction SilentlyContinue | Remove-Item -Force
Get-ChildItem (Join-Path $stage "web") -Filter "*.test.mjs" -ErrorAction SilentlyContinue | Remove-Item -Force
Get-ChildItem (Join-Path $stage "web") -Filter "*.png" -ErrorAction SilentlyContinue | Remove-Item -Force
# 原图 jpg 只用于生成 webp，页面不引用，不带走
Get-ChildItem (Join-Path $stage "web\assets") -Filter "*.jpg" -ErrorAction SilentlyContinue | Remove-Item -Force

# 3) 知识库（ASCII 路径 web/kb，引擎会自动找到）
$kbSrc = Join-Path $root "知识库\经济模式版"
if (-not (Test-Path $kbSrc)) { throw "找不到知识库目录：$kbSrc" }
$kbDst = Join-Path $stage "web\kb"
New-Item -ItemType Directory -Path $kbDst | Out-Null
Copy-Item (Join-Path $kbSrc "*.md") $kbDst
$kbCount = (Get-ChildItem $kbDst -Filter "*.md").Count
if ($kbCount -lt 7) { throw "知识库只有 $kbCount 个 md，预期 7 个" }

# 4) 部署脚本一起带上，便于在服务器上重跑
New-Item -ItemType Directory -Path (Join-Path $stage "deploy") | Out-Null
foreach ($f in @("setup.sh", "check.sh", "nginx.conf", "xinghuo.service", "env.example", "README.md")) {
  Copy-Item (Join-Path (Join-Path $root "deploy") $f) (Join-Path $stage "deploy")
}

# 5) 打包（Windows 10+ 自带 tar.exe）
if (Test-Path $out) { Remove-Item $out -Force }
tar -czf $out -C $stage web deploy
if ($LASTEXITCODE -ne 0) { throw "tar 失败（需要 Windows 自带的 tar.exe）" }

$mb = [math]::Round((Get-Item $out).Length / 1MB, 1)
Remove-Item $stage -Recurse -Force

Write-Host ""
Write-Host "打包完成：$out ($mb MB)"
Write-Host "下一步："
Write-Host "  scp deploy\xinghuo-web.tar.gz deploy\setup.sh root@服务器IP:/tmp/"
Write-Host "  ssh root@服务器IP 'bash /tmp/setup.sh /tmp/xinghuo-web.tar.gz'"

