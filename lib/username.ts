// lib/username.ts — 用户名规则与改名事务（唯一校验 + 旧名历史保留）
// 站点所有关联（文章 / 页面 / 评论 / 会话）都通过 userId 外键，改用户名只需更新 User 表
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';

export const USERNAME_RE = /^[A-Za-z0-9_-]{3,32}$/;

export const USERNAME_RULE_HINT = '用户名只能包含字母 数字 下划线和短横线 长度 3-32 位';

export interface RenameResult {
  changed: boolean;
  error?: string;
}

/**
 * 改名：事务内校验唯一性、保留旧名到历史表、更新用户
 * - 别人的当前用户名 / 历史用户名都不可用
 * - 自己用过的历史用户名可以回收
 */
export async function renameUser(id: string, rawUsername: string): Promise<RenameResult> {
  const username = rawUsername.trim();

  return db.$transaction(async (tx) => {
    const current = await tx.user.findUnique({ where: { id }, select: { username: true } });
    if (!current) return { changed: false, error: '用户不存在' };
    if (current.username === username) return { changed: false };
    if (!USERNAME_RE.test(username)) return { changed: false, error: USERNAME_RULE_HINT };

    const taken = await tx.user.findUnique({ where: { username }, select: { id: true } });
    if (taken) return { changed: false, error: '用户名已被占用' };

    const history = await tx.usernameHistory.findUnique({ where: { username }, select: { userId: true } });
    if (history) {
      if (history.userId !== id) return { changed: false, error: '该用户名曾被使用 已被保留' };
      // 回收自己用过的旧名
      await tx.usernameHistory.delete({ where: { username } });
    }

    // 旧名入历史，防止被他人抢注
    await tx.usernameHistory.upsert({
      where: { username: current.username },
      update: { userId: id, changedAt: new Date() },
      create: { username: current.username, userId: id },
    });
    await tx.user.update({ where: { id }, data: { username } });

    return { changed: true };
  });
}

/**
 * 清理超期的用户名历史
 * 保留天数取站点设置 usernameHistoryKeepDays（0 视为永久保留，不清理）
 * 由系统调度器与 /api/cron/username-history 调用
 */
export async function pruneUsernameHistory(): Promise<{ removed: number; keepDays: number }> {
  const site = await getSiteSetting();
  const keepDays = Number(site.usernameHistoryKeepDays ?? 10);
  if (!Number.isFinite(keepDays) || keepDays <= 0) return { removed: 0, keepDays: 0 };

  const cutoff = new Date(Date.now() - keepDays * 24 * 60 * 60 * 1000);
  const result = await db.usernameHistory.deleteMany({ where: { changedAt: { lt: cutoff } } });
  return { removed: result.count, keepDays };
}
