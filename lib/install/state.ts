// lib/install/state.ts — 安装状态判定（带短 TTL 缓存）
// 真相只有两处：data/.installed 标记文件、数据库里的站长用户。
// 内存缓存只是省掉每个请求的 existsSync + count，多进程部署靠 TTL 在几秒内收敛；
// 进程重启等价于清缓存，下次请求自动回源。
// 注意：这里不引用 @/lib/paths，因为那个模块带 server-only，middleware 引用会打包失败。
import fs from 'node:fs';
import path from 'node:path';
import { db } from '@/lib/prisma';

export interface InstallState {
  /** 是否已完成安装 */
  installed: boolean;
  /** 标记文件是否存在 */
  hasMarker: boolean;
  /** 是否已存在站长用户：老站点迁移过来的库没有标记文件也算已安装 */
  hasSiteOwner: boolean;
}

/** 缓存有效期：多实例部署时其他进程最多晚这么久感知安装完成 */
const TTL_MS = 4000;

const g = globalThis as unknown as {
  __rnInstallState?: { at: number; value: InstallState };
};

/** 安装标记文件：<数据根>/.installed，跟着数据目录一起备份和迁移 */
export function installMarkerPath(): string {
  const custom = (process.env.RN_DATA_DIR || '').trim();
  const root = custom ? path.resolve(custom) : path.join(process.cwd(), 'data');
  return path.join(root, '.installed');
}

async function probe(): Promise<InstallState> {
  const hasMarker = fs.existsSync(installMarkerPath());
  let hasSiteOwner = false;
  try {
    hasSiteOwner = (await db.user.count({ where: { siteOwner: true } })) > 0;
  } catch {
    // 表还没建好（迁移没跑）时按未安装处理，交给安装页的环境检查提示
    hasSiteOwner = false;
  }
  return { installed: hasMarker || hasSiteOwner, hasMarker, hasSiteOwner };
}

/** 读取安装状态，命中 TTL 缓存直接返回；force 强制回源 */
export async function getInstallState(force = false): Promise<InstallState> {
  const now = Date.now();
  const cached = g.__rnInstallState;
  if (!force && cached && now - cached.at < TTL_MS) return cached.value;
  const value = await probe();
  g.__rnInstallState = { at: now, value };
  return value;
}

export async function isInstalled(): Promise<boolean> {
  return (await getInstallState()).installed;
}

export function clearInstallCache(): void {
  delete g.__rnInstallState;
}

/** 写安装标记并清本地缓存（先落盘再清，进程中途被 kill 也不影响判定） */
export function writeInstallMarker(meta?: Record<string, unknown>): void {
  const file = installMarkerPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload = { installedAt: new Date().toISOString(), ...meta };
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
  clearInstallCache();
}
