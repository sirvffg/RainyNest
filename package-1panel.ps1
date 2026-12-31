#Requires -Version 5.1
<#
.SYNOPSIS
  RainyNest 一键构建并打包成可导入 1Panel（Node.js 运行环境 / 宝塔 Node 项目）的 zip。

.DESCRIPTION
  在 Windows 开发机上完成 prisma generate + next build，再把运行所需的文件收集到一个干净的
  发布目录并压缩。包内不放 node_modules（better-sqlite3 / sharp / Prisma engine 都是平台相关
  二进制，Windows 版到 Linux 必崩），由服务器端 npm install 时按平台自行安装。

.PARAMETER Mode
  prebuilt（默认）: 包含 .next 构建产物，服务器装完依赖即可启动
  source          : 只打源码，服务器首次启动时执行 npm run build

.PARAMETER ForceInstall
  强制重跑 npm ci（默认 node_modules 已存在就跳过）

.PARAMETER SkipBuild
  跳过 next build，直接使用现有 .next（仅 prebuilt 模式有效）

.PARAMETER WithDatabase
  把本机 data/db 下的 sqlite 数据库一并打包（迁移站点时用，全新部署别加）

.PARAMETER KeepStaging
  保留临时组装目录，便于检查包内容

.EXAMPLE
  .\package-1panel.ps1
.EXAMPLE
  .\package-1panel.ps1 -Mode source
.EXAMPLE
  .\package-1panel.ps1 -WithDatabase -ForceInstall
#>
[CmdletBinding()]
param(
  [ValidateSet('prebuilt', 'source')]
  [string]$Mode = 'prebuilt',

  [switch]$ForceInstall,
  [switch]$SkipBuild,
  [switch]$WithDatabase,
  [switch]$KeepStaging,

  [string]$OutDir = 'dist'
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
Set-Location $Root

# 控制台按 UTF-8 输出，避免 npm / node 的中文日志乱码
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Write-Info([string]$Text) { Write-Host "    $Text" -ForegroundColor Gray }
function Write-Ok([string]$Text) { Write-Host "    $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow }
function Fail([string]$Text) { Write-Host "`n[失败] $Text" -ForegroundColor Red; exit 1 }

function Copy-Tree {
  param(
    [Parameter(Mandatory = $true)][string]$Source,
    [Parameter(Mandatory = $true)][string]$Dest,
    [string[]]$ExcludeDirs = @(),
    [string[]]$ExcludeFiles = @()
  )
  $roboArgs = @($Source, $Dest, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:2', '/W:1')
  if ($ExcludeDirs.Count -gt 0) { $roboArgs += '/XD'; $roboArgs += $ExcludeDirs }
  if ($ExcludeFiles.Count -gt 0) { $roboArgs += '/XF'; $roboArgs += $ExcludeFiles }
  & robocopy @roboArgs | Out-Null
  if ($LASTEXITCODE -ge 8) { Fail "复制失败：$Source -> $Dest（robocopy 退出码 $LASTEXITCODE）" }
}

function Write-LfFile([string]$Path, [string]$Content) {
  $lf = $Content -replace "`r`n", "`n"
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $lf, $utf8)
}

# ── 0. 环境检查 ────────────────────────────────────────────
Write-Step '检查构建环境'
if (-not (Test-Path (Join-Path $Root 'package.json'))) { Fail "未找到 package.json，请在项目根目录运行本脚本（当前：$Root）" }
foreach ($exe in @('node', 'npm', 'npx', 'robocopy')) {
  if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { Fail "未找到 $exe，请先安装 Node.js 20 LTS" }
}
$nodeVersion = (& node -v).TrimStart('v')
Write-Info "node $nodeVersion / 项目 $Root"
if ([int]($nodeVersion.Split('.')[0]) -lt 20) { Fail "Node 版本过低（$nodeVersion），项目要求 20 及以上" }

# package.json 含中文，必须按 UTF-8 读取（PS 5.1 的 Get-Content 会按 ANSI 解码而失败）
$pkg = [System.IO.File]::ReadAllText((Join-Path $Root 'package.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$version = $pkg.version

# ── 1. 依赖 ────────────────────────────────────────────────
Write-Step '准备依赖'
if ($ForceInstall -or -not (Test-Path (Join-Path $Root 'node_modules\next'))) {
  Write-Info '执行 npm ci（首次或强制重装，耗时较长）'
  & npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Fail 'npm ci 失败，请检查网络或删除 node_modules 后重试' }
  Write-Ok '依赖安装完成'
} else {
  Write-Ok 'node_modules 已存在，跳过安装（需要重装请加 -ForceInstall）'
}

Write-Step '生成 Prisma 客户端'
& npm run prisma:generate
if ($LASTEXITCODE -ne 0) { Fail 'prisma generate 失败' }
Write-Ok '主库与统计库客户端已生成'

# ── 2. 生产构建 ────────────────────────────────────────────
if ($Mode -eq 'prebuilt') {
  if ($SkipBuild) {
    if (-not (Test-Path (Join-Path $Root '.next\BUILD_ID'))) { Fail '-SkipBuild 需要已存在的 .next 构建产物' }
    Write-Step '跳过构建（复用现有 .next）'
  } else {
    Write-Step '执行生产构建（next build，包含 momark / monaco 资源同步）'
    if (Test-Path (Join-Path $Root '.next')) {
      Write-Info '清理旧 .next（如本地 dev server 正在运行，构建后需重启）'
      Remove-Item (Join-Path $Root '.next') -Recurse -Force
    }
    & npm run build
    if ($LASTEXITCODE -ne 0) { Fail 'next build 失败，请查看上方输出' }
    if (-not (Test-Path (Join-Path $Root '.next\BUILD_ID'))) { Fail '构建结束后未找到 .next\BUILD_ID' }
    Write-Ok '构建完成'
  }
} else {
  Write-Step '源码模式：跳过 next build'
}

# ── 3. 组装发布目录 ────────────────────────────────────────
Write-Step '组装发布目录'
$staging = Join-Path (Join-Path $Root $OutDir) '.staging'
if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
New-Item -ItemType Directory -Path $staging -Force | Out-Null

if ($Mode -eq 'prebuilt') {
  # cache 只是构建缓存、trace 是构建追踪文件，运行时都不需要
  Copy-Tree -Source (Join-Path $Root '.next') -Dest (Join-Path $staging '.next') -ExcludeDirs @('cache', 'diagnostics') -ExcludeFiles @('trace')
  Write-Ok '.next 构建产物'
}

# momark(150MB) / monaco 由服务器端 prestart 从 node_modules 重新同步，不进包
Copy-Tree -Source (Join-Path $Root 'public') -Dest (Join-Path $staging 'public') -ExcludeDirs @('momark', 'monaco')
Write-Ok 'public 静态资源（momark / monaco 由服务器自动同步）'

# scripts 同时是插件与主题的安装目录，属于站点资产，必须带走
Copy-Tree -Source (Join-Path $Root 'scripts') -Dest (Join-Path $staging 'scripts') -ExcludeDirs @('*.deleted-*', '*.bak-*')
Write-Ok 'scripts（含已安装插件 / 主题）'

# 源码目录带上：服务器端 prisma generate、seed.ts 运行、后续重新构建都需要
foreach ($dir in @('app', 'components', 'lib', 'types', 'prisma', 'prisma-analytics', 'generated')) {
  if (Test-Path (Join-Path $Root $dir)) {
    Copy-Tree -Source (Join-Path $Root $dir) -Dest (Join-Path $staging $dir)
  }
}
Write-Ok '源码、Prisma schema 与迁移、统计库客户端'

$singleFiles = @(
  'package.json', 'package-lock.json', 'next.config.ts', 'tsconfig.json',
  'next-env.d.ts', 'postcss.config.mjs', 'tailwind.config.ts',
  'middleware.ts', 'instrumentation.ts', 'ecosystem.config.js',
  '.env', '.env.example'
)
foreach ($file in $singleFiles) {
  $from = Join-Path $Root $file
  if (Test-Path $from) { Copy-Item $from (Join-Path $staging $file) -Force }
}
Write-Ok '配置文件与 .env'

# ── 4. 运行时数据目录 ──────────────────────────────────────
Write-Step '创建运行时数据目录'
foreach ($dir in @('db', 'uploads', 'emoji-library', 'plugins-db', 'plugins-json', 'upload-chunks', 'cache', 'backups', 'logs')) {
  New-Item -ItemType Directory -Path (Join-Path $staging "data\$dir") -Force | Out-Null
}
if ($WithDatabase) {
  $dbSource = Join-Path $Root 'data\db'
  if (Test-Path $dbSource) {
    Get-ChildItem $dbSource -File | Where-Object { $_.Extension -in @('.db', '.db-wal', '.db-shm') } | ForEach-Object {
      Copy-Item $_.FullName (Join-Path $staging 'data\db') -Force
    }
    Write-Ok '已附带本机数据库（data/db）'
  } else {
    Write-Note '未找到 data\db，跳过数据库附带'
  }
} else {
  Write-Info '未附带数据库：服务器首次启动自动建表并写入种子数据（加 -WithDatabase 可迁移现有数据）'
}

# ── 5. 规范化环境变量 ──────────────────────────────────────
Write-Step '规范化发布包 .env'
$envPath = Join-Path $staging '.env'
$envText = ''
if (Test-Path $envPath) { $envText = [System.IO.File]::ReadAllText($envPath, [System.Text.Encoding]::UTF8) }

function Set-DotEnvValue {
  param([string]$Text, [string]$Key, [string]$Value)
  $escaped = [regex]::Escape($Key)
  # 先删掉被注释掉的同名旧行，避免包内出现两份同名配置
  $Text = [regex]::Replace($Text, '(?m)^[ \t]*#[ \t]*' + $escaped + '[ \t]*=.*(?:\r?\n)?', '')
  $line = '{0}="{1}"' -f $Key, $Value
  $pattern = '(?m)^[ \t]*' + $escaped + '[ \t]*=.*$'
  if ([regex]::IsMatch($Text, $pattern)) { return [regex]::Replace($Text, $pattern, $line) }
  if ($Text -and -not $Text.EndsWith("`n")) { $Text += "`n" }
  return $Text + $line + "`n"
}

# 源 .env 里那行「不固定 NEXTAUTH_URL」的注释说明在部署环境里是矛盾的，一并去掉
$envText = [regex]::Replace($envText, '(?m)^[ \t]*#.*NEXTAUTH_URL.*(?:\r?\n)?', '')
# 扩展开发令牌已迁到后台「设置 → 站点 → 运维」，部署包里不再带环境变量
$envText = [regex]::Replace($envText, '(?m)^[ \t]*EXT_DEV_TOKEN[ \t]*=.*(?:\r?\n)?', '')

# NEXTAUTH_URL 固定本机 3000，不沿用开发机域名；两个会话密钥留空，交给 boot.sh 首次启动生成
$envText = Set-DotEnvValue -Text $envText -Key 'NEXTAUTH_URL' -Value 'http://localhost:3000'
$envText = Set-DotEnvValue -Text $envText -Key 'NEXTAUTH_SECRET' -Value ''
$envText = Set-DotEnvValue -Text $envText -Key 'AUTH_SECRET' -Value ''
[System.IO.File]::WriteAllText($envPath, $envText, (New-Object System.Text.UTF8Encoding($false)))
if (Test-Path $envPath) {
  Write-Ok 'NEXTAUTH_URL=http://localhost:3000，NEXTAUTH_SECRET / AUTH_SECRET 留空（服务器首次启动自动生成并写回）'
} else {
  Write-Note '.env 不存在：请确认 DATABASE_URL 指向 data/db/blog.db'
}

# ── 6. 启动脚本 ────────────────────────────────────────────
Write-Step '生成启动脚本与部署说明'

$bootScript = @'
#!/usr/bin/env bash
# RainyNest 启动脚本
# 1Panel Node.js 运行环境「启动命令」填：bash boot.sh
set -euo pipefail
cd "$(dirname "$0")"

export NODE_ENV=production
PORT="${PORT:-3000}"
export PORT

mkdir -p data/db data/uploads data/emoji-library data/plugins-db data/plugins-json data/upload-chunks data/cache data/backups data/logs

# 会话密钥：包内留空，首次启动生成 32 字节随机值并写回 .env，之后重启沿用同一份
ensure_session_secret() {
  node -e '
const fs = require("fs");
const crypto = require("crypto");
const keys = ["NEXTAUTH_SECRET", "AUTH_SECRET"];
const file = ".env";
let text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
const isEmpty = (key) => {
  const m = text.match(new RegExp("^[ \\t]*" + key + "[ \\t]*=(.*)$", "m"));
  if (!m) return true;
  return m[1].trim().replace(/^["\x27]|["\x27]$/g, "") === "";
};
if (!keys.some(isEmpty)) process.exit(0);
const value = crypto.randomBytes(32).toString("base64");
for (const key of keys) {
  const pattern = new RegExp("^[ \\t]*" + key + "[ \\t]*=.*$", "m");
  if (pattern.test(text)) {
    text = text.replace(pattern, key + "=\"" + value + "\"");
  } else {
    if (text && !text.endsWith("\n")) text += "\n";
    text += key + "=\"" + value + "\"\n";
  }
}
fs.writeFileSync(file, text);
console.log("[boot] 已生成会话密钥并写入 .env");
'
}
ensure_session_secret

if [ ! -d node_modules/next ]; then
  echo "[boot] 未发现依赖，执行 npm install（首次启动耗时较长，建议先在面板点安装依赖）"
  npm install --include=dev --no-audit --no-fund
fi

echo "[boot] 生成 Prisma 客户端"
npx prisma generate
npx prisma generate --schema=prisma-analytics/analytics.prisma

if [ ! -f .next/BUILD_ID ]; then
  echo "[boot] 未发现构建产物，执行 next build"
  npm run build
fi

echo "[boot] 执行数据库迁移与初始化"
# 迁移是照着既有库增量补写的，部分迁移假设列已存在（如 Attachment.scene），
# 空库逐条 migrate deploy 必然失败：先用 schema 直接建表，再标记历史迁移已应用
DB_FILE="$(node -e "console.log(require('./scripts/lib/data-root.cjs').dbDir() + '/blog.db')")"
if [ ! -f "$DB_FILE" ]; then
  echo "[boot] 空库初始化：按 schema 直接建表"
  npx prisma db push --skip-generate --schema=prisma/schema.prisma
  node scripts/baseline-migrations.js
fi
npx prisma migrate deploy --schema=prisma/schema.prisma
npx prisma migrate deploy --schema=prisma-analytics/analytics.prisma
node scripts/init-analytics-db.js
node scripts/init-fts.js

echo "[boot] 启动 Next.js：0.0.0.0:$PORT"
exec node node_modules/next/dist/bin/next start -p "$PORT" -H 0.0.0.0
'@
Write-LfFile -Path (Join-Path $staging 'boot.sh') -Content $bootScript
Write-Ok 'boot.sh'

$readme = @'
RainyNest 1Panel 部署包
==================================================

包内容
  .next/            预构建产物（source 模式无此目录）
  public/           静态资源，momark 与 monaco 在服务器启动时自动从 node_modules 同步
  scripts/          插件与主题安装目录，属于站点资产
  app components lib types   源码（服务器生成客户端、写入种子数据时需要）
  prisma prisma-analytics    schema 与迁移
  generated/        统计库 Prisma 客户端
  data/             运行时数据目录（数据库、附件、插件配置都在这里，备份只需备份它）
  boot.sh           启动脚本，自动完成生成客户端 / 迁移 / 初始化 / 启动
  .env              环境变量

1Panel 操作步骤
  1. 网站 -> Node 项目（运行环境）-> 创建
  2. 源码：上传本 zip，运行目录指向解压后的目录（package.json 所在层）
  3. Node 版本：20.x
  4. 端口：3000
  5. 安装依赖：npm install --include=dev（一定要包含 devDependencies，prisma CLI 与 tsx 在里面）
  6. 启动命令：bash boot.sh
  7. 创建反向代理网站，代理到 http://127.0.0.1:3000

首次启动自动执行
  prisma generate -> 空库按 schema 建表并标记历史迁移 -> migrate deploy -> 统计库 / 全文索引初始化
  说明：prisma/migrations 是照着既有库增量补写的，空库逐条 deploy 会失败，所以首次用 db push 建表
  会话密钥：NEXTAUTH_SECRET / AUTH_SECRET 在包内留空，boot.sh 首次启动生成 32 字节随机值
  并写回 .env，之后每次重启沿用同一份，不会让用户掉登录

首次访问会进入安装向导
  访问站点根地址会自动跳到 /install，按四步完成：环境自检 -> 站点信息 -> 管理员账号 -> 完成
  安装成功后写入 data/.installed 标记，之后不再出现向导
  数据库里已有站长用户的站点（例如用 -WithDatabase 迁移过来的）会被直接放行，不弹安装页
  忘记管理员密码时删除 data/.installed 无效，用 npm run db:seed 重置为 admin / admin123

上线后必须处理
  1. 建议在后台改一次管理员密码
  2. 用域名访问时把 .env 里的 NEXTAUTH_URL 改成 https://你的域名，或直接删掉这一行
     （AUTH_TRUST_HOST=true 会按请求的 Host 自动判断）。保持 http://localhost:3000
     的话登录成功会跳转到 localhost，域名访问会失败
  3. data/ 目录不要暴露到 Web 根目录，只有 public 下的内容对外
  4. 备份时只需打包 data/ 目录
  5. 多台服务器不要共用同一份 .env（会话密钥必须各不相同）

常见问题
  上传 zip 提示体积超限：面板设置里调大上传限制，或改用 -Mode source 打源码包
  启动后 502：先看 pm2 / 面板日志，多半是依赖没装完或端口不是 3000
  定时任务：默认 inline 模式由 Web 进程执行，无需额外进程
'@
Write-LfFile -Path (Join-Path $staging 'README-1PANEL.txt') -Content $readme
Write-Ok 'README-1PANEL.txt'

# ── 7. 空目录占位 ──────────────────────────────────────────
Write-Step '为空目录补 .bak 占位'
$placeholderCount = 0
$dataStaging = Join-Path $staging 'data'
if (Test-Path $dataStaging) {
  foreach ($dir in (Get-ChildItem $dataStaging -Recurse -Directory -Force)) {
    if (-not (Get-ChildItem -LiteralPath $dir.FullName -Force | Select-Object -First 1)) {
      Set-Content -LiteralPath (Join-Path $dir.FullName '.bak') -Value '' -NoNewline
      $placeholderCount++
    }
  }
}
Write-Ok "$placeholderCount 个数据目录已补 .bak（部分解压工具会丢弃空目录）"

# ── 8. 压缩 ────────────────────────────────────────────────
Write-Step '压缩为 zip'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$zipName = "rainynest-$version-$Mode-$stamp.zip"
$zipPath = Join-Path (Join-Path $Root $OutDir) $zipName
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
# 必须手工写条目：ZipFile.CreateFromDirectory 在 Windows 上把分隔符写成反斜杠，
# Linux 解压出来会变成 ".next\BUILD_ID" 这样的错乱文件名
$zipStream = [System.IO.File]::Open($zipPath, [System.IO.FileMode]::Create)
$archive = New-Object System.IO.Compression.ZipArchive($zipStream, [System.IO.Compression.ZipArchiveMode]::Create)
$entryCount = 0
try {
  $prefixLength = $staging.Length + 1
  # 先写目录条目：zip 不会自动保留空目录，data/db 这批空目录必须显式带上
  foreach ($dir in (Get-ChildItem $staging -Recurse -Directory)) {
    $dirName = $dir.FullName.Substring($prefixLength).Replace('\', '/') + '/'
    [void]$archive.CreateEntry($dirName)
  }
  foreach ($file in (Get-ChildItem $staging -Recurse -File)) {
    $entryName = $file.FullName.Substring($prefixLength).Replace('\', '/')
    $entry = $archive.CreateEntry($entryName, [System.IO.Compression.CompressionLevel]::Optimal)
    $entryStream = $entry.Open()
    try {
      $source = [System.IO.File]::Open($file.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
      try { $source.CopyTo($entryStream) } finally { $source.Dispose() }
    } finally {
      $entryStream.Dispose()
    }
    $entryCount++
  }
} finally {
  $archive.Dispose()
  $zipStream.Dispose()
}
if (-not (Test-Path $zipPath)) { Fail 'zip 创建失败' }

$zipMb = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
Write-Ok "$zipName（$zipMb MB，$entryCount 个文件）"

if (-not $KeepStaging) { Remove-Item $staging -Recurse -Force }

# ── 9. 摘要 ────────────────────────────────────────────────
Write-Host "`n打包完成" -ForegroundColor Green
Write-Host "  文件  $(Join-Path $OutDir $zipName)" -ForegroundColor White
Write-Host "  大小  $zipMb MB" -ForegroundColor White
Write-Host "`n1Panel / 宝塔 导入步骤" -ForegroundColor Cyan
Write-Host "  1) 网站 -> Node 项目 -> 创建，上传该 zip，运行目录为解压目录" -ForegroundColor Gray
Write-Host "  2) Node 版本 20.x，端口 3000" -ForegroundColor Gray
Write-Host "  3) 安装依赖：npm install --include=dev" -ForegroundColor Gray
Write-Host "  4) 启动命令：bash boot.sh" -ForegroundColor Gray
Write-Host "  5) 反向代理到 http://127.0.0.1:3000" -ForegroundColor Gray
Write-Host "`n首次访问站点会自动进入安装向导，按步骤设置站点信息与管理员账号" -ForegroundColor Yellow
Write-Host "用域名访问时记得把 .env 里的 NEXTAUTH_URL 改成你的域名，否则登录会跳回 localhost" -ForegroundColor Yellow
