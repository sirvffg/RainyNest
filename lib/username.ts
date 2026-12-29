// lib/username.ts — 用户名规则与改名事务（唯一校验 + 旧名历史保留）
// 站点所有关联（文章 / 页面 / 评论 / 会话）都通过 userId 外键，改用户名只需更新 User 表
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { taskDetail } from '@/lib/scheduler/log';

export const USERNAME_RE = /^[\u4e00-\u9fffA-Za-z0-9_-]{3,20}$/;

export const USERNAME_RULE_HINT = '用户名只能包含中文 字母 数字 下划线和短横线 长度 3-20 位';

/** 解析保留名单（换行 / 逗号 / 分号分隔 不区分大小写） */
export function parseReservedNames(raw: string | null | undefined): Set<string> {
  const set = new Set<string>();
  for (const item of String(raw ?? '').split(/[\r\n,，;；]+/)) {
    const value = item.trim().toLowerCase();
    if (value) set.add(value);
  }
  return set;
}

/** 判断名称是否命中站点保留名单（用户名与显示名称共用同一份名单） */
export async function checkReservedName(value: string): Promise<boolean> {
  const site = await getSiteSetting();
  return parseReservedNames(site.reservedUsernames).has(value.trim().toLowerCase());
}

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
  // 保留名单在事务外读取 避免 SQLite 事务内再走全局连接查询
  const site = await getSiteSetting();
  const reserved = parseReservedNames(site.reservedUsernames);

  return db.$transaction(async (tx) => {
    const current = await tx.user.findUnique({
      where: { id },
      select: { username: true, siteOwner: true },
    });
    if (!current) return { changed: false, error: '用户不存在' };
    if (current.username === username) return { changed: false };
    if (!USERNAME_RE.test(username)) return { changed: false, error: USERNAME_RULE_HINT };
    // 站长不受保留名单限制
    if (!current.siteOwner && reserved.has(username.toLowerCase())) {
      return { changed: false, error: '该用户名已被保留 不允许使用' };
    }

    // 用户名查重忽略大小写 排除自己
    const takenRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "User"
      WHERE LOWER(TRIM("username")) = ${username.toLowerCase()} AND "id" <> ${id}
      LIMIT 1
    `;
    if (takenRows.length > 0) return { changed: false, error: '用户名已被占用' };

    // 历史用户名同样忽略大小写查重；自己用过的可以回收
    const historyRows = await tx.$queryRaw<Array<{ id: string; userId: string }>>`
      SELECT "id", "userId" FROM "UsernameHistory"
      WHERE LOWER(TRIM("username")) = ${username.toLowerCase()}
      LIMIT 1
    `;
    const history = historyRows[0];
    if (history) {
      if (history.userId !== id) return { changed: false, error: '该用户名曾被使用 已被保留' };
      await tx.usernameHistory.delete({ where: { id: history.id } });
    }

    // 旧名入历史，防止被他人抢注（先清理自己同名的历史记录）
    const oldNameRows = await tx.$queryRaw<Array<{ id: string; userId: string }>>`
      SELECT "id", "userId" FROM "UsernameHistory"
      WHERE LOWER(TRIM("username")) = LOWER(${current.username})
    `;
    for (const row of oldNameRows) {
      if (row.userId !== id) return { changed: false, error: '原用户名存在冲突 请联系管理员' };
      await tx.usernameHistory.delete({ where: { id: row.id } });
    }
    await tx.usernameHistory.create({
      data: { username: current.username, userId: id },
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
  if (!Number.isFinite(keepDays) || keepDays <= 0) {
    taskDetail('站点设置为永久保留旧用户名，本轮不清理');
    return { removed: 0, keepDays: 0 };
  }

  const cutoff = new Date(Date.now() - keepDays * 24 * 60 * 60 * 1000);
  const stale = await db.usernameHistory.findMany({
    where: { changedAt: { lt: cutoff } },
    orderBy: { changedAt: 'asc' },
    select: { username: true, changedAt: true },
    take: 30,
  });
  const result = await db.usernameHistory.deleteMany({ where: { changedAt: { lt: cutoff } } });
  for (const row of stale) {
    taskDetail(`删除旧用户名 ${row.username}（改于 ${row.changedAt.toLocaleDateString('zh-CN')}，保留期 ${keepDays} 天）`);
  }
  if (result.count > stale.length) taskDetail(`… 本轮共删除 ${result.count} 条`);
  if (stale.length === 0) taskDetail(`没有超过保留期（${keepDays} 天）的旧用户名`);
  return { removed: result.count, keepDays };
}
