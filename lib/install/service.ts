// lib/install/service.ts — 安装流程：一个事务写完基础数据，失败整体回滚
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { db } from '@/lib/prisma';
import { clearSiteSettingCache } from '@/lib/site';
import { clearThemeCache } from '@/lib/theme';
import { getInstallState, writeInstallMarker } from './state';
import { seedBaseData } from './seed';
import { sealCurrentVersion } from '@/lib/version';

export interface InstallInput {
  site: { title: string; url: string; description?: string | null; autoOrigin?: boolean };
  admin: { username: string; email: string; displayName?: string | null; password: string };
  withDemo: boolean;
}

/**
 * 按安装选项调整 .env 的 NEXTAUTH_URL
 * autoOrigin = true：删除该行，Auth.js 按请求 Host 自动判断（IP、域名都能访问）
 * autoOrigin = false：把站点地址写入该行，固定对外地址（需重启进程生效）
 */
function syncNextAuthUrl(siteUrl: string, autoOrigin: boolean) {
  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  let text = fs.readFileSync(envPath, 'utf8');
  text = text.replace(/^[ \t]*NEXTAUTH_URL[ \t]*=.*(?:\r?\n)?/gm, '');
  if (!autoOrigin) {
    const fixed = `NEXTAUTH_URL="${siteUrl}"\n`;
    if (/^[ \t]*AUTH_TRUST_HOST[ \t]*=/m.test(text)) {
      text = text.replace(/^([ \t]*AUTH_TRUST_HOST[ \t]*=)/m, `${fixed}$1`);
    } else {
      if (text && !text.endsWith('\n')) text += '\n';
      text += `${fixed}AUTH_TRUST_HOST="true"\n`;
    }
  }
  fs.writeFileSync(envPath, text);
}

export class InstallError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'InstallError';
    this.status = status;
  }
}

/** 执行安装；已安装、并发重复提交都会被拒绝 */
export async function runInstall(input: InstallInput): Promise<void> {
  const state = await getInstallState(true);
  if (state.installed) throw new InstallError('站点已完成安装，不能重复执行', 403);

  // 密码哈希放在事务外，避免占着 SQLite 写锁做 CPU 运算
  const passwordHash = await bcrypt.hash(input.admin.password, 10);

  await db.$transaction(
    async (tx) => {
      // 事务内再确认一次，挡住两个请求同时通过上面检查的情况
      const ownerCount = await tx.user.count({ where: { siteOwner: true } });
      if (ownerCount > 0) throw new InstallError('站点已完成安装，不能重复执行', 403);

      await seedBaseData(tx, {
        admin: {
          username: input.admin.username,
          email: input.admin.email,
          displayName: (input.admin.displayName || input.admin.username).trim(),
          passwordHash,
          siteOwner: true,
        },
        withDemo: input.withDemo,
        site: {
          title: input.site.title,
          url: input.site.url,
          description: input.site.description ?? undefined,
        },
      });
    },
    { timeout: 30000, maxWait: 10000 }
  );

  // 先落盘标记再清缓存：进程中途被 kill 也不会回到未安装状态
  writeInstallMarker({ admin: input.admin.username, siteUrl: input.site.url });
  clearSiteSettingCache();
  clearThemeCache();

  // .env 里的登录跳转地址跟随安装选项，写失败不影响安装结果
  try {
    syncNextAuthUrl(input.site.url, input.site.autoOrigin !== false);
  } catch (err) {
    console.error('[Install] .env 更新失败（可在服务器手动调整 NEXTAUTH_URL）:', err);
  }

  // 安装完成即对齐版本封印，之后升级与重新构建也会自动对齐，不需要人工点
  try {
    await sealCurrentVersion();
  } catch (err) {
    console.error('[Install] 版本封印失败（不影响安装结果）:', err);
  }
}
