#Requires -Version 5.1
<#
.SYNOPSIS
  RainyNest 一键构建并打包成可导入 1Panel（Node.js 运行环境 / 宝塔 Node 项目）的 zip。

.DESCRIPTION
  在 Windows 开发机上完成 prisma generate + next build，再把运行所需的文件收集到一个干净的
  发布目录并压缩。包内不放 node_modules（better-sqlite3 / sharp / Prisma engine 都是平台相关
  二进制，Windows 版到 Linux 必崩），由服务器端 npm install 时按平台自行安装。

.PARAMETER Mode
  release  （推荐）: 一次产出完整安装包与站内升级包，两者共用同一份构建
  prebuilt（默认）: 包含 .next 构建产物，服务器装完依赖即可启动（新站安装用）
  source          : 只打源码，服务器首次启动时执行 npm run build
  upgrade         : 站内升级包，不含 .env / data / README，带签名清单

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
  .\package-1panel.ps1 -Mode release
.EXAMPLE
  .\package-1panel.ps1 -Mode source
.EXAMPLE
  .\package-1panel.ps1 -WithDatabase -ForceInstall
#>
[CmdletBinding()]
param(
  [ValidateSet('release', 'prebuilt', 'source', 'upgrade')]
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

# ── release：一次产出完整安装包 + 站内升级包（同一份构建，版本号一致）───────
# 完整包给新站安装（含 .env 模板、data 目录骨架、预置空库）
# 升级包给老站上传（不含 .env / data / README，带签名清单）
if ($Mode -eq 'release') {
  $self = $PSCommandPath
  $shared = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $self, '-OutDir', $OutDir)
  if ($ForceInstall) { $shared += '-ForceInstall' }
  if ($WithDatabase) { $shared += '-WithDatabase' }
  if ($KeepStaging) { $shared += '-KeepStaging' }

  $first = $shared + @('-Mode', 'prebuilt')
  if ($SkipBuild) { $first += '-SkipBuild' }
  & powershell @first
  if ($LASTEXITCODE -ne 0) { Write-Host "`n[失败] 完整安装包生成失败" -ForegroundColor Red; exit 1 }

  # 复用刚构建好的 .next，避免二次构建
  & powershell @shared -Mode upgrade -SkipBuild
  if ($LASTEXITCODE -ne 0) { Write-Host "`n[失败] 升级包生成失败" -ForegroundColor Red; exit 1 }

  Write-Host "`n完整安装包与站内升级包均已生成，位于 $(Join-Path $Root $OutDir)" -ForegroundColor Green
  exit 0
}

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
if ($Mode -ne 'source') {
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

if ($Mode -ne 'source') {
  # 只排除顶层 .next\cache（构建缓存）与 .next\trace（构建追踪），运行时都不需要。
  # 必须传完整路径：robocopy 的 /XD 按目录名匹配，写 'cache' 会把
  # .next\server\app\console\tools\cache 这类页面目录一并排掉，线上就是 MODULE_NOT_FOUND
  Copy-Tree -Source (Join-Path $Root '.next') -Dest (Join-Path $staging '.next') `
    -ExcludeDirs @((Join-Path $Root '.next\cache'), (Join-Path $Root '.next\diagnostics')) `
    -ExcludeFiles @((Join-Path $Root '.next\trace'))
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
  'middleware.ts', 'instrumentation.ts', 'ecosystem.config.js'
)
# 升级包不带 .env：会话密钥与站点地址必须沿用服务器现有配置
if ($Mode -ne 'upgrade') { $singleFiles += @('.env', '.env.example') }
foreach ($file in $singleFiles) {
  $from = Join-Path $Root $file
  if (Test-Path $from) { Copy-Item $from (Join-Path $staging $file) -Force }
}
Write-Ok '配置文件与 .env'

# 只带加密后的验签公钥：私钥与明文公钥都不进分发产物
if (Test-Path (Join-Path $Root 'keys\root-public.pem')) {
  & node (Join-Path $Root 'keys\build-public-bundle.mjs')
  if ($LASTEXITCODE -ne 0) { Fail '加密公钥生成失败' }
}
$bundleDir = Join-Path $Root 'keys\resources'
if (Test-Path $bundleDir) {
  Copy-Tree -Source $bundleDir -Dest (Join-Path $staging 'keys\resources')
  Write-Ok 'keys/resources（加密验签公钥）'
} else {
  Write-Note '缺少 keys/resources：站点将无法验签升级包'
}

# ── 4. 运行时数据目录（升级包不含数据目录）──────────────────
if ($Mode -ne 'upgrade') {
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
  Write-Info '未附带数据库：服务器首次启动自动建表（加 -WithDatabase 可迁移现有数据）'
}

# ── 4.1 预生成空数据库 ─────────────────────────────────────
# 提前把空库连同迁移记录一起做好，服务器启动时只剩 migrate deploy 与初始化，
# 这样依赖里不再需要 tsx 等构建期工具，面板直接 npm install 即可
if (-not $WithDatabase -and $Mode -eq 'prebuilt') {
  Write-Step '预生成空数据库'
  $tmpData = Join-Path $env:TEMP 'rainynest-pkg-db'
  if (Test-Path $tmpData) { Remove-Item $tmpData -Recurse -Force }
  $tmpDbDir = Join-Path $tmpData 'db'
  New-Item -ItemType Directory -Path $tmpDbDir -Force | Out-Null

  $plainUrl = 'file:' + ((Join-Path $tmpDbDir 'blog.db') -replace '\\', '/')
  $analyticsUrl = 'file:' + ((Join-Path $tmpDbDir 'analytics.db') -replace '\\', '/')
  $savedDataRoot = $env:RN_DATA_DIR
  $savedDbUrl = $env:DATABASE_URL
  $savedAnalyticsUrl = $env:ANALYTICS_DATABASE_URL
  $env:RN_DATA_DIR = $tmpData
  $env:DATABASE_URL = $plainUrl
  $env:ANALYTICS_DATABASE_URL = $analyticsUrl

  try {
    & npx prisma db push --skip-generate --schema=prisma/schema.prisma 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw '预生成主库失败：prisma db push' }
    & node scripts/baseline-migrations.js 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw '预生成主库失败：baseline-migrations' }
    & npx prisma migrate deploy --schema=prisma/schema.prisma 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw '预生成主库失败：migrate deploy' }
    & npx prisma migrate deploy --schema=prisma-analytics/analytics.prisma 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw '预生成统计库失败：migrate deploy' }
    & node scripts/init-analytics-db.js 2>&1 | Out-Null
    & node scripts/init-fts.js 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw '预生成统计库失败：init' }
  } finally {
    $env:RN_DATA_DIR = $savedDataRoot
    $env:DATABASE_URL = $savedDbUrl
    $env:ANALYTICS_DATABASE_URL = $savedAnalyticsUrl
  }

  # 只带走干净的空库：不含用户、不含 .installed，服务器首次访问仍是安装向导
  Get-ChildItem $tmpDbDir -File | Where-Object { $_.Extension -in @('.db', '.db-wal', '.db-shm') } | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $staging 'data\db') -Force
  }
  Remove-Item $tmpData -Recurse -Force
  Write-Ok 'data/db 已预置空库（迁移已标记，启动时无需建表）'
}
}

# ── 5. 规范化环境变量（升级包沿用服务器现有 .env）──────────
if ($Mode -ne 'upgrade') {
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

# NEXTAUTH_URL 不写死：Auth.js 在 trustHost 下按请求 Host 判断，
# 写死 localhost 会让后台未登录访问被跳到 localhost:3000/signin，IP 与域名都不通
# 只删启用的赋值行，注释掉的示例行保留，方便部署后照着改
$envText = [regex]::Replace($envText, '(?m)^[ \t]*NEXTAUTH_URL[ \t]*=.*(?:\r?\n)?', '')
# 扩展开发令牌已迁到后台「设置 → 站点 → 运维」，部署包里不再带环境变量
$envText = [regex]::Replace($envText, '(?m)^[ \t]*EXT_DEV_TOKEN[ \t]*=.*(?:\r?\n)?', '')
$envText = Set-DotEnvValue -Text $envText -Key 'AUTH_TRUST_HOST' -Value 'true'
# 两个会话密钥留空，交给 boot.sh 首次启动生成
$envText = Set-DotEnvValue -Text $envText -Key 'NEXTAUTH_SECRET' -Value ''
$envText = Set-DotEnvValue -Text $envText -Key 'AUTH_SECRET' -Value ''

# 兜底：部署后看到的 .env 每条配置上方都要有说明，源文件里缺注释的键在这里补齐
$envComments = [ordered]@{
  'DATABASE_URL'           = '# 主库：文章 页面 评论 用户 附件等业务数据；相对路径基于 prisma/ 目录解析'
  'ANALYTICS_DATABASE_URL' = '# 统计库：PV 在线人数 登录日志 聚合结果；与主库分离，损坏时可直接删除重建'
  'RN_SCHEDULER_MODE'      = '# 定时任务归属：inline=Web 进程执行 external=独立 worker off=全部关闭'
  'RN_DATA_DIR'            = '# 数据根目录：默认 <项目根>/data，自定义时同步修改上面两个 DATABASE_URL'
  'BACKUP_DIR'             = '# 备份输出目录：建议指向与数据根不同的磁盘'
  'NEXTAUTH_SECRET'        = '# 会话密钥（v4 名称）：与 AUTH_SECRET 必须一致，换掉等于全站强制登出'
  'AUTH_SECRET'            = '# 同上同一把钥匙（v5 名称 AUTH_SECRET）：两行值必须完全一致'
  'AUTH_TRUST_HOST'        = '# 信任请求头里的 Host 推断站点地址：反代与多域名部署必须为 true'
}
$envOut = New-Object System.Collections.Generic.List[string]
foreach ($line in ($envText -split "`n")) {
  if ($line.TrimStart() -match '^([A-Za-z_][A-Za-z0-9_]*)[ \t]*=') {
    $key = $Matches[1]
    if ($envComments.Contains($key)) {
      $prev = ''
      if ($envOut.Count -gt 0) { $prev = $envOut[$envOut.Count - 1].TrimStart() }
      # 上一行已经是注释就不重复插入
      if (-not $prev.StartsWith('#')) { $envOut.Add($envComments[$key]) }
    }
  }
  $envOut.Add($line)
}
$envText = $envOut -join "`n"

[System.IO.File]::WriteAllText($envPath, $envText, (New-Object System.Text.UTF8Encoding($false)))
if (Test-Path $envPath) {
  Write-Ok 'NEXTAUTH_URL 已移除（按请求 Host 自适应），AUTH_TRUST_HOST=true，两个会话密钥留空（服务器首次启动自动生成并写回）'
} else {
  Write-Note '.env 不存在：请确认 DATABASE_URL 指向 data/db/blog.db'
}
}

# ── 6. 启动脚本 ────────────────────────────────────────────
Write-Step '生成启动脚本与部署说明'

$bootScript = @'
#!/usr/bin/env bash
# RainyNest 启动脚本
# 1Panel Node.js 运行环境「启动命令」填：bash boot.sh
set -Eeuo pipefail
cd "$(dirname "$0")"

export NODE_ENV=production
PORT="${PORT:-3000}"
export PORT

DATA_ROOT="${RN_DATA_DIR:-$PWD/data}"
DB_FILE="$DATA_ROOT/db/blog.db"

log() { echo "[boot] $*"; }
die() { echo "[boot] ✗ $*" >&2; exit 1; }
trap 'echo "[boot] ✗ 启动中断（第 ${LINENO} 行），见上方错误" >&2' ERR

mkdir -p "$DATA_ROOT/db" "$DATA_ROOT/uploads" "$DATA_ROOT/emoji-library" "$DATA_ROOT/plugins-db" "$DATA_ROOT/plugins-json" "$DATA_ROOT/upload-chunks" "$DATA_ROOT/cache" "$DATA_ROOT/backups" "$DATA_ROOT/logs"

# 会话密钥：包内留空，首次启动生成 32 字节随机值并写回 .env，之后重启沿用同一份
node scripts/ensure-session-secret.js || die "会话密钥生成失败（检查 .env 是否可写）"

if [ ! -d node_modules/next ]; then
  echo "[boot] 未发现依赖，执行 npm install（首次启动耗时较长，建议先在面板点安装依赖）"
  npm install --no-audit --no-fund || die "npm install 失败"
fi

echo "[boot] 同步前端静态资源"
node scripts/ensure-extensions.js || die "扩展安装态同步失败"
node scripts/generate-theme-registry.js || die "主题注册表生成失败"
node scripts/sync-momark.js || die "Momark 资源同步失败"
node scripts/sync-monaco.js || die "Monaco 资源同步失败"

echo "[boot] 生成 Prisma 客户端"
npx prisma generate || die "主库 Prisma 客户端生成失败"
npx prisma generate --schema=prisma-analytics/analytics.prisma || die "统计库 Prisma 客户端生成失败"

if [ ! -f .next/BUILD_ID ]; then
  echo "[boot] 未发现构建产物，执行 next build"
  npm run build || die "next build 失败"
fi

echo "[boot] 执行数据库迁移与初始化"
# 迁移是照着既有库增量补写的，部分迁移假设列已存在（如 Attachment.scene），
# 空库逐条 migrate deploy 必然失败：先用 schema 直接建表，再标记历史迁移已应用
if [ ! -f "$DB_FILE" ]; then
  echo "[boot] 空库初始化：按 schema 直接建表"
  npx prisma db push --skip-generate --schema=prisma/schema.prisma || die "主库建表失败"
  node scripts/baseline-migrations.js || die "历史迁移标记失败"
fi
npx prisma migrate deploy --schema=prisma/schema.prisma || die "主库迁移失败"
npx prisma migrate deploy --schema=prisma-analytics/analytics.prisma || die "统计库迁移失败：先确认没有其他实例占用 data/db/analytics.db（database is locked）"
node scripts/init-analytics-db.js || die "统计库初始化失败"
node scripts/init-fts.js || die "全文索引初始化失败"

echo "[boot] 校验数据库结构"
node scripts/verify-databases.js || die "数据库校验未通过，见上方缺表清单"

echo "[boot] 启动 Next.js：0.0.0.0:$PORT"
# 守护循环：站内升级后写入 data/.restart-requested 并退出进程，检测到标记就自动重新启动
# next 的退出码在这里自己判断：解除 ERR trap 并关掉 errexit，端口占用/崩溃都不会中断脚本
trap - ERR
set +e
while :; do
  rm -f data/.restart-requested
  # 升级包带来新依赖时升级接口会写 data/.needs-install：先补装再启动，避免 MODULE_NOT_FOUND
  if [ -f data/.needs-install ]; then
    echo "[boot] 检测到升级包带来的依赖变化，先执行 npm install"
    if npm install --no-audit --no-fund; then
      rm -f data/.needs-install
    else
      echo "[boot] ✗ 依赖安装失败（见上方 npm 输出）。处理后在服务器执行 npm install 再重启"
      exit 1
    fi
  fi
  node node_modules/next/dist/bin/next start -p "$PORT" -H 0.0.0.0
  status=$?
  if [ -f data/.restart-requested ]; then
    echo "[boot] 检测到升级重启请求，重新加载服务"
    continue
  fi
  if [ "$status" -ne 0 ]; then
    echo "[boot] Next.js 启动失败（退出码 $status）。若为 EADDRINUSE，先执行：ss -lntp | grep $PORT 找出占用进程并结束，再重启"
  else
    echo "[boot] 进程退出，状态码 $status"
  fi
  exit $status
done
'@
Write-LfFile -Path (Join-Path $staging 'boot.sh') -Content $bootScript
Write-Ok 'boot.sh'

if ($Mode -ne 'upgrade') {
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
  data/             运行时数据目录（含预置的空数据库，备份只需备份它）
  boot.sh           启动脚本，自动完成生成客户端 / 迁移 / 初始化 / 启动
  .env              环境变量

1Panel 操作步骤
  1. 网站 -> Node 项目（运行环境）-> 创建
  2. 源码：上传本 zip，运行目录指向解压后的目录（package.json 所在层）
  3. Node 版本：20.x
  4. 端口：3000
  5. 安装依赖：npm install（prisma CLI 已在 dependencies，不需要 --include=dev）
  6. 启动命令：bash boot.sh
  7. 创建反向代理网站，代理到 http://127.0.0.1:3000

首次启动自动执行
  包内已预置空数据库（表结构与迁移记录都在），启动只做 prisma generate -> migrate deploy -> 统计库 / 全文索引初始化
  说明：prisma/migrations 是照着既有库增量补写的，空库逐条 deploy 会失败，所以建库改由打包时完成
  若 data/db/blog.db 被删掉，boot.sh 会自动用 db push 重新建表并标记历史迁移
  会话密钥：NEXTAUTH_SECRET / AUTH_SECRET 在包内留空，boot.sh 首次启动生成 32 字节随机值
  并写回 .env，之后每次重启沿用同一份，不会让用户掉登录

首次访问会进入安装向导
  访问站点根地址会自动跳到 /install，按四步完成：环境自检 -> 站点信息 -> 管理员账号 -> 完成
  站点信息里的「自动识别访问地址」默认开启：.env 不写 NEXTAUTH_URL，IP 与域名都能登录
  关掉它则把填写的站点地址固定进 NEXTAUTH_URL，只有该地址可用，需重启进程生效
  安装成功后写入 data/.installed 标记，之后不再出现向导
  数据库里已有站长用户的站点（例如用 -WithDatabase 迁移过来的）会被直接放行，不弹安装页
  忘记管理员密码时删除 data/.installed 无效，执行 npx tsx prisma/seed.ts 重置为 admin / admin123（npx 会自动下载 tsx）

上线后必须处理
  1. 建议在后台改一次管理员密码
  2. 登录地址按请求的 Host 自动判断（AUTH_TRUST_HOST=true），IP、域名都能直接访问
     包内已不再写 NEXTAUTH_URL；若必须固定对外地址，再在 .env 手动加 NEXTAUTH_URL=https://你的域名
  3. data/ 目录不要暴露到 Web 根目录，只有 public 下的内容对外
  4. 备份时只需打包 data/ 目录
  5. 多台服务器不要共用同一份 .env（会话密钥必须各不相同）
  6. 站内上传升级包前，把站点 nginx 的 client_max_body_size 调到 200m 以上
     宝塔默认 50m，近百 MB 的升级包会在 nginx 层被拒（浏览器显示 Failed to fetch）
     命令：awk 'BEGIN{d=0} /listen[ \t]+3000;/{ if(!d){ print "    client_max_body_size 200m;"; d=1 } } {print}' 站点conf > 临时 && mv 临时 站点conf && nginx -t && nginx -s reload

常见问题
  上传 zip 提示体积超限：面板设置里调大上传限制，或改用 -Mode source 打源码包
  启动后 502：先看 pm2 / 面板日志，多半是依赖没装完或端口不是 3000
  定时任务：默认 inline 模式由 Web 进程执行，无需额外进程
'@
Write-LfFile -Path (Join-Path $staging 'README-1PANEL.txt') -Content $readme
Write-Ok 'README-1PANEL.txt'
}

# ── 6.2 升级包清单与签名 ───────────────────────────────────
if ($Mode -eq 'upgrade') {
  Write-Step '生成升级清单并用私钥签名'
  $privateKey = Join-Path $Root 'keys\root-private.pem'
  if (-not (Test-Path $privateKey)) { Fail '缺少 keys/root-private.pem：升级包必须在持有私钥的打包机上生成' }
  if (-not (Test-Path (Join-Path $staging '.next\BUILD_ID'))) { Fail '升级包缺少 .next\BUILD_ID，无法生成清单' }

  $buildId = (Get-Content (Join-Path $staging '.next\BUILD_ID') -Raw).Trim()
  $prefixLength = $staging.Length + 1
  $hashLines = @(foreach ($f in (Get-ChildItem $staging -Recurse -File | Sort-Object FullName)) {
    $rel = $f.FullName.Substring($prefixLength).Replace('\', '/')
    $h = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLower()
    "$rel|$h"
  })
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $contentHash = -join ($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes(($hashLines -join "`n"))) | ForEach-Object { $_.ToString('x2') })
  $createdAt = (Get-Date).ToString('o')
  $manifest = [ordered]@{
    version     = $version
    buildId     = $buildId
    createdAt   = $createdAt
    contentHash = $contentHash
    signature   = ''
    algorithm   = 'ed25519'
    fileCount   = $hashLines.Count
    generator   = 'package-1panel.ps1'
  }
  $manifestPath = Join-Path $staging 'upgrade-manifest.json'
  [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))

  # 私钥只在本机，调用 keys/sign-upgrade.mjs 完成 Ed25519 签名并回填
  & node (Join-Path $Root 'keys\sign-upgrade.mjs') $manifestPath
  if ($LASTEXITCODE -ne 0) { Fail '升级清单签名失败' }
  Write-Ok "已签名 v$version / $($hashLines.Count) 个文件（Ed25519）"
}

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
if ($Mode -eq 'upgrade') {
  Write-Host "`n升级包用法" -ForegroundColor Cyan
  Write-Host "  1) 登录站点后台 -> 系统 -> RainyNest -> 版本管理器" -ForegroundColor Gray
  Write-Host "  2) 点「上传升级包」，选择本文件（已用本机私钥签名，站点仅用公钥验签）" -ForegroundColor Gray
  Write-Host "  3) 升级完成后点「立即重启」，boot.sh 守护循环会自动重新拉起服务" -ForegroundColor Gray
} else {
Write-Host "`n1Panel / 宝塔 导入步骤" -ForegroundColor Cyan
Write-Host "  1) 网站 -> Node 项目 -> 创建，上传该 zip，运行目录为解压目录" -ForegroundColor Gray
Write-Host "  2) Node 版本 20.x，端口 3000" -ForegroundColor Gray
Write-Host "  3) 安装依赖：npm install" -ForegroundColor Gray
Write-Host "  4) 启动命令：bash boot.sh" -ForegroundColor Gray
Write-Host "  5) 反向代理到 http://127.0.0.1:3000" -ForegroundColor Gray
Write-Host "`n首次访问站点会自动进入安装向导，按步骤设置站点信息与管理员账号" -ForegroundColor Yellow
Write-Host "登录地址按请求 Host 自动判断，IP 与域名都能访问；反向代理需透传 Host 头" -ForegroundColor Yellow
}
