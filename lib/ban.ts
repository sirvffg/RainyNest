// lib/ban.ts — 封禁与申诉的统一实现（账号封禁 / IP 封禁 / 申诉）
// 账号封禁状态存在 User.bannedAt（与 status 独立），IP 封禁存 IpBan，申诉存 BanAppeal
// IP 封禁检查在每个请求上都跑，必须走内存缓存，否则会把 SQLite 打满
import 'server-only';
import { db } from './prisma';
import { revokeAllSessions } from './session-store';
import { getSiteSetting } from './site';
import { resolveClientIp } from './comment/ip';

/** 申诉凭证 Cookie：提交申诉后写入，用于在封禁页反复查看处理进度 */
export const APPEAL_COOKIE = 'rn_ban_appeal';

/** IP 封禁缓存时长：封禁 / 解封后由 invalidateIpBanCache 立即失效，其余情况最多晚 1 分钟生效 */
const IP_BAN_TTL_MS = 60 * 1000;

export interface IpBanInfo {
  ip: string;
  reason: string | null;
  expiresAt: Date | null;
}

const g = globalThis as unknown as {
  __rnIpBanCache?: Map<string, { info: IpBanInfo | null; at: number }>;
};
const cache: Map<string, { info: IpBanInfo | null; at: number }> = (g.__rnIpBanCache ??= new Map());

/** IP 归一化：去掉 IPv4 映射前缀、统一小写；回环地址返回原值 */
export function normalizeIp(raw: string | null | undefined): string {
  const value = (raw || '').trim();
  if (!value) return '';
  const mapped = value.startsWith('::ffff:') ? value.slice(7) : value;
  return mapped.toLowerCase();
}

/** 回环地址不允许封禁：否则本地调试 / 反代同机会被自己锁在门外 */
export function isLoopbackIp(ip: string): boolean {
  const value = normalizeIp(ip);
  return value === '::1' || value === '127.0.0.1' || value.startsWith('127.');
}

/** 按站点「访客 IP 获取方式」解析真实 IP */
export async function getRequestIp(req: { headers: Headers }): Promise<string> {
  const site = await getSiteSetting();
  const ip = resolveClientIp(req.headers, site);
  return normalizeIp(ip);
}

/** 查询当前生效的 IP 封禁（带内存缓存；过期的封禁视为未封禁并顺手清理记录） */
export async function findActiveIpBan(ip: string): Promise<IpBanInfo | null> {
  const key = normalizeIp(ip);
  if (!key) return null;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < IP_BAN_TTL_MS) return hit.info;

  let info: IpBanInfo | null = null;
  try {
    const row = await db.ipBan.findUnique({
      where: { ip: key },
      select: { ip: true, reason: true, expiresAt: true },
    });
    if (row) {
      if (row.expiresAt && row.expiresAt.getTime() <= now) {
        // 到期自动解封：删记录，避免过期数据一直参与判断
        await db.ipBan.delete({ where: { ip: key } }).catch(() => {});
      } else {
        info = row;
      }
    }
  } catch {
    // 数据库不可用时按未封禁处理，避免整站被打不开
    return null;
  }
  cache.set(key, { info, at: now });
  return info;
}

/** 失效 IP 封禁缓存：不传则整体清空 */
export function invalidateIpBanCache(ip?: string) {
  if (!ip) {
    cache.clear();
    return;
  }
  cache.delete(normalizeIp(ip));
}

/** 封禁账号：可选同时封禁该用户最近登录 IP（回环地址跳过） */
export async function banUserAccount(options: {
  userId: string;
  reason: string;
  operatorId: string | null;
  alsoIp?: boolean;
}): Promise<{ ip: string | null; banUserId: string }> {
  const user = await db.user.findUnique({
    where: { id: options.userId },
    select: { id: true, lastLoginIp: true, siteOwner: true },
  });
  if (!user) throw new Error('用户不存在');
  if (user.siteOwner) throw new Error('站长账号不能被封禁');

  await db.user.update({
    where: { id: user.id },
    data: { bannedAt: new Date(), banReason: options.reason, bannedBy: options.operatorId },
  });
  // 立即吊销全部会话：封禁后不能靠旧 Cookie 继续访问
  await revokeAllSessions(user.id);

  const ip = options.alsoIp ? normalizeIp(user.lastLoginIp) : '';
  if (ip && !isLoopbackIp(ip)) {
    await db.ipBan.upsert({
      where: { ip },
      update: { reason: options.reason, bannedBy: options.operatorId, expiresAt: null },
      create: { ip, reason: options.reason, bannedBy: options.operatorId },
    });
    invalidateIpBanCache(ip);
  }
  return { ip: ip || null, banUserId: user.id };
}

/** 解封账号：只清封禁字段，不动 status（禁用状态由管理员单独维护） */
export async function unbanUserAccount(userId: string): Promise<void> {
  await db.user.update({
    where: { id: userId },
    data: { bannedAt: null, banReason: null, bannedBy: null },
  });
}

/** 封禁 IP（回环地址拒绝） */
export async function banIpAddress(options: {
  ip: string;
  reason: string;
  operatorId: string | null;
  expiresAt?: Date | null;
}): Promise<void> {
  const ip = normalizeIp(options.ip);
  if (!ip) throw new Error('IP 不能为空');
  if (isLoopbackIp(ip)) throw new Error('本机回环地址不能封禁');
  await db.ipBan.upsert({
    where: { ip },
    update: { reason: options.reason, bannedBy: options.operatorId, expiresAt: options.expiresAt ?? null },
    create: { ip, reason: options.reason, bannedBy: options.operatorId, expiresAt: options.expiresAt ?? null },
  });
  invalidateIpBanCache(ip);
}

/** 解封 IP */
export async function unbanIpAddress(ip: string): Promise<void> {
  const key = normalizeIp(ip);
  if (!key) return;
  await db.ipBan.deleteMany({ where: { ip: key } });
  invalidateIpBanCache(key);
}

/** 该 IP 最近登录过的用户（解封 IP 时提示是否一起解封这些账号） */
export async function listUsersByIp(ip: string, limit = 10) {
  const key = normalizeIp(ip);
  if (!key) return [];
  return db.user.findMany({
    where: { lastLoginIp: key },
    select: { id: true, username: true, displayName: true, bannedAt: true },
    take: limit,
  });
}

export interface AppealView {
  id: string;
  token: string;
  ip: string | null;
  username: string | null;
  content: string;
  contact: string | null;
  status: string;
  reply: string | null;
  /** 申诉诉求：ip = 仅解封 IP，user = 仅解封账号，both = 两者都解封 */
  target: string;
  /** 封禁原因快照（封禁解除后仍可查看） */
  banReason: string | null;
  /** IP 归属地快照 */
  location: string | null;
  createdAt: string;
  handledAt: string | null;
}

/** 留言角色：站长与申诉人共用 reply 字段，每行带前缀区分 */
export type ReplyRole = 'admin' | 'user';

/** 追加一条留言：保留历史对话，新留言追加在末尾 */
export function appendReply(previous: string | null, role: ReplyRole, text: string): string {
  const label = role === 'admin' ? '【站长】' : '【申诉人】';
  const line = `${label}${text.trim()}`;
  const base = (previous || '').trim();
  if (!base) return line;
  if (base.includes(line)) return base;
  return `${base}\n\n${line}`;
}

/** 按凭证读取申诉（申诉页展示进度用） */
export async function getAppealByToken(token: string): Promise<AppealView | null> {
  if (!token) return null;
  const row = await db.banAppeal.findUnique({ where: { token } });
  if (!row) return null;
  return {
    id: row.id,
    token: row.token,
    ip: row.ip,
    username: row.username,
    content: row.content,
    contact: row.contact,
    status: row.status,
    reply: row.reply,
    target: row.target,
    banReason: row.banReason,
    location: row.location,
    createdAt: row.createdAt.toISOString(),
    handledAt: row.handledAt ? row.handledAt.toISOString() : null,
  };
}
