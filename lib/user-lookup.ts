// lib/user-lookup.ts — 用户查找与唯一性校验（邮箱 / 用户名统一小写归一，避免大小写绕过）
import 'server-only';
import { db } from './prisma';
import { canonicalizeEmail } from './email-policy';

/** 邮箱统一小写去空格 */
export function normalizeEmail(raw: string | null | undefined): string {
  return String(raw ?? '').trim().toLowerCase();
}

/** 按邮箱取用户 ID（忽略历史数据大小写差异） */
export async function resolveUserIdByEmail(raw: string): Promise<string | null> {
  const email = normalizeEmail(raw);
  if (!email) return null;
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "User" WHERE LOWER(TRIM("email")) = ${email} LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

/** 按用户名取用户 ID（忽略大小写） */
export async function resolveUserIdByUsername(raw: string): Promise<string | null> {
  const username = String(raw ?? '').trim();
  if (!username) return null;
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "User" WHERE LOWER(TRIM("username")) = LOWER(${username}) LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

/** 登录标识（用户名或邮箱）解析为本地用户 ID */
export async function resolveUserIdByIdentifier(raw: string): Promise<string | null> {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  if (value.includes('@')) {
    return (await resolveUserIdByEmail(value)) ?? (await resolveUserIdByUsername(value));
  }
  return (await resolveUserIdByUsername(value)) ?? (await resolveUserIdByEmail(value));
}

/** 邮箱是否已被占用（不区分大小写，可排除指定用户） */
export async function isEmailTaken(raw: string, excludeUserId?: string): Promise<boolean> {
  const id = await resolveUserIdByEmail(raw);
  return Boolean(id && id !== excludeUserId);
}

/** 用户名是否已被占用（不区分大小写，可排除指定用户） */
export async function isUsernameTaken(raw: string, excludeUserId?: string): Promise<boolean> {
  const id = await resolveUserIdByUsername(raw);
  return Boolean(id && id !== excludeUserId);
}

/** 用户名历史是否被他人占用（不区分大小写） */
export async function isUsernameHistoryTaken(raw: string, excludeUserId?: string): Promise<boolean> {
  const username = String(raw ?? '').trim().toLowerCase();
  if (!username) return false;
  const rows = await db.$queryRaw<Array<{ userId: string }>>`
    SELECT "userId" FROM "UsernameHistory" WHERE LOWER(TRIM("username")) = ${username} LIMIT 1
  `;
  const row = rows[0];
  return Boolean(row && row.userId !== excludeUserId);
}

/** 规范化别名邮箱冲突检测（Gmail 点号 / + 标签、Outlook + 标签等） */
export async function hasCanonicalEmailConflict(
  raw: string,
  excludeUserId?: string
): Promise<boolean> {
  const target = canonicalizeEmail(normalizeEmail(raw));
  if (!target) return false;
  const users = await db.user.findMany({ select: { id: true, email: true } });
  return users.some(
    (user) =>
      user.id !== excludeUserId && canonicalizeEmail(normalizeEmail(user.email)) === target
  );
}

/** 占位邮箱域名：邮件通道关闭时后台可不填邮箱，email 列非空且唯一，用不可投递地址占位 */
export const NO_EMAIL_DOMAIN = 'no-email.invalid';

/** 生成占位邮箱（由用户名派生，用户名唯一即邮箱唯一） */
export function placeholderEmail(username: string): string {
  return `${normalizeEmail(username)}@${NO_EMAIL_DOMAIN}`;
}

/** 是否占位邮箱：对外展示与校验时一律视为未绑定邮箱 */
export function isPlaceholderEmail(raw: string | null | undefined): boolean {
  return normalizeEmail(raw).endsWith(`@${NO_EMAIL_DOMAIN}`);
}
