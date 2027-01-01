// app/api/console/system/upgrade/route.ts — 站内升级：上传升级包 → 校验签名 → 备份 → 覆盖 → 迁移
// 专用导入流程（不走统一上传接口），必须在服务端校验权限与升级包签名
import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import AdmZip from 'adm-zip';
import { requirePermission } from '@/lib/api-auth';
import {
  compareVersions,
  readCurrentVersion,
  sealCurrentVersion,
  verifyManifestSignature,
} from '@/lib/version';

export const runtime = 'nodejs';
export const maxDuration = 300;

const run = promisify(execFile);

/** 升级包内不允许出现的路径：数据目录、环境变量、依赖、数据库文件 */
function isExcluded(entry: string): boolean {
  const p = entry.replace(/\\/g, '/');
  if (p.startsWith('data/') || p === 'data') return true;
  if (p === '.env' || p.startsWith('.env.')) return true;
  if (p === 'upgrade-manifest.json') return true;
  if (p.startsWith('node_modules/')) return true;
  if (/\.db(-wal|-shm|-journal)?$/.test(p)) return true;
  if (p.startsWith('.next.bak/')) return true;
  return false;
}

function safe(entry: string): boolean {
  const p = entry.replace(/\\/g, '/');
  return !p.split('/').some((seg) => seg === '..' || seg === '');
}

/**
 * 运行时依赖指纹：用于判断升级包是否带来了新的 dependencies。
 * 升级接口不执行 npm install，依赖变化时必须让 boot.sh 先补装再启动。
 */
function dependencyFingerprint(root: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const deps = pkg.dependencies ?? {};
    return JSON.stringify(Object.keys(deps).sort().map((key) => [key, deps[key]]));
  } catch {
    return '';
  }
}

async function migrate(root: string) {
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const schemas = ['prisma/schema.prisma', 'prisma-analytics/analytics.prisma'];
  for (const schema of schemas) {
    try {
      await run(npx, ['prisma', 'migrate', 'deploy', `--schema=${schema}`], {
        cwd: root,
        timeout: 120_000,
        env: { ...process.env, NODE_ENV: 'production' },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`数据库迁移失败（${schema}）：${msg.slice(0, 300)}`);
    }
  }
}

export async function POST(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  const root = process.cwd();
  const dataDir = path.join(root, 'data');
  const workDir = path.join(dataDir, '.upgrade');
  const stamp = Date.now();
  const zipPath = path.join(workDir, `upgrade-${stamp}.zip`);
  const tmpDir = path.join(workDir, `unpack-${stamp}`);

  try {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: '请选择升级包文件' }, { status: 400 });
    }
    if (file.size > 300 * 1024 * 1024) {
      return NextResponse.json({ error: '升级包超过 300MB' }, { status: 400 });
    }

    fs.mkdirSync(workDir, { recursive: true });
    fs.writeFileSync(zipPath, Buffer.from(await file.arrayBuffer()));

    const zip = new AdmZip(zipPath);
    const manifestEntry = zip.getEntry('upgrade-manifest.json');
    if (!manifestEntry) {
      return NextResponse.json({ error: '不是有效的升级包（缺少 upgrade-manifest.json）' }, { status: 400 });
    }
    const manifest = JSON.parse(zip.readAsText(manifestEntry)) as {
      version: string;
      buildId: string;
      createdAt: string;
      contentHash: string;
      signature: string;
    };

    if (!verifyManifestSignature(manifest, manifest.signature)) {
      return NextResponse.json(
        { error: '升级包签名校验失败：请使用官方私钥签名的升级包，或确认包内 keys/root-public.pem 与打包机一致' },
        { status: 400 }
      );
    }

    const current = readCurrentVersion();
    if (compareVersions(manifest.version, current) <= 0) {
      return NextResponse.json(
        { error: `升级包版本 ${manifest.version} 不高于当前版本 ${current}，无需升级` },
        { status: 400 }
      );
    }

    // 解压到临时目录，避免半途失败污染站点
    zip.extractAllTo(tmpDir, true);
    const buildIdFile = path.join(tmpDir, '.next/BUILD_ID');
    if (!fs.existsSync(buildIdFile)) {
      return NextResponse.json({ error: '升级包缺少构建产物（.next/BUILD_ID）' }, { status: 400 });
    }
    if (fs.readFileSync(buildIdFile, 'utf8').trim() !== manifest.buildId) {
      return NextResponse.json({ error: '升级包构建 ID 与清单不一致，包可能已损坏' }, { status: 400 });
    }

    // 备份旧构建：重命名比复制快，失败可回滚
    const depsBefore = dependencyFingerprint(root);
    const nextDir = path.join(root, '.next');
    const bakDir = path.join(root, '.next.bak');
    if (fs.existsSync(bakDir)) fs.rmSync(bakDir, { recursive: true, force: true });
    if (fs.existsSync(nextDir)) fs.renameSync(nextDir, bakDir);

    // 覆盖其他文件（排除数据目录与环境变量）
    const copied: string[] = [];
    const walk = (dir: string, rel = '') => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const relPath = rel ? `${rel}/${item.name}` : item.name;
        if (isExcluded(relPath) || !safe(relPath)) continue;
        const src = path.join(dir, item.name);
        const dest = path.join(root, relPath);
        if (item.isDirectory()) {
          fs.mkdirSync(dest, { recursive: true });
          walk(src, relPath);
        } else {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(src, dest);
          copied.push(relPath);
        }
      }
    };

    // 先整体换上新的构建目录，再覆盖其余源码文件
    const extractNext = path.join(tmpDir, '.next');
    if (fs.existsSync(extractNext)) {
      if (fs.existsSync(nextDir)) fs.rmSync(nextDir, { recursive: true, force: true });
      fs.cpSync(extractNext, nextDir, { recursive: true });
      fs.rmSync(extractNext, { recursive: true, force: true });
    }
    walk(tmpDir);

    // 数据库字段升级：执行包内新增的 prisma 迁移
    await migrate(root);

    // 重新封印新版本；依赖有变化时写 .needs-install 让 boot.sh 先补装再启动，
    // 不写 .restart-requested，避免守护循环把服务重启到缺依赖的状态
    const sealed = await sealCurrentVersion();
    const depsChanged = dependencyFingerprint(root) !== depsBefore;
    fs.writeFileSync(path.join(dataDir, depsChanged ? '.needs-install' : '.restart-requested'), new Date().toISOString());

    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(zipPath, { force: true });

    return NextResponse.json({
      ok: true,
      from: current,
      to: sealed.version,
      buildId: sealed.buildId,
      copied: copied.length,
      needsInstall: depsChanged,
      needsRestart: !depsChanged,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Upgrade] 升级失败:', err);
    return NextResponse.json({ error: `升级失败：${msg.slice(0, 400)}` }, { status: 500 });
  }
}
