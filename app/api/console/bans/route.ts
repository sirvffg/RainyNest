// app/api/console/bans/route.ts — 封禁管理：封禁 / 解封账号与 IP、审核申诉、给申诉人留言
// 全部写操作都在服务端校验 user:update 权限（不依赖前端隐藏按钮）
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { createInAppNotification, notifyContact } from '@/lib/notify';
import {
  appendReply,
  banIpAddress,
  banUserAccount,
  findActiveIpBan,
  listUsersByIp,
  normalizeIp,
  unbanIpAddress,
  unbanUserAccount,
} from '@/lib/ban';

export const runtime = 'nodejs';

const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ban-user'),
    userId: z.string().min(1),
    // 封禁原因选填
    reason: z.string().trim().max(200).optional(),
    alsoIp: z.boolean().optional(),
  }),
  z.object({ action: z.literal('unban-user'), userId: z.string().min(1) }),
  z.object({
    action: z.literal('ban-ip'),
    ip: z.string().trim().min(3),
    // 封禁原因选填
    reason: z.string().trim().max(200).optional(),
  }),
  z.object({ action: z.literal('unban-ip'), ip: z.string().trim().min(3) }),
  z.object({
    action: z.literal('appeal-approve'),
    appealId: z.string().min(1),
    reply: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('appeal-reject'),
    appealId: z.string().min(1),
    reply: z.string().trim().min(2, '请填写驳回说明').max(500),
  }),
  z.object({
    action: z.literal('appeal-reply'),
    appealId: z.string().min(1),
    reply: z.string().trim().min(1, '留言不能为空').max(500),
  }),
]);

type Action = z.infer<typeof schema>;

/** 封禁概览：待处理申诉、IP 封禁、被封账号 */
export async function GET(req: NextRequest) {
  const check = await requirePermission('user:update');
  if (check) return check;

  const status = req.nextUrl.searchParams.get('status') || '';
  const where = status === 'PENDING' || status === 'APPROVED' || status === 'REJECTED' ? { status } : {};

  const [appeals, ipBans, bannedUsers, pendingCount] = await Promise.all([
    db.banAppeal.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 }),
    db.ipBan.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
    db.user.findMany({
      where: { bannedAt: { not: null } },
      select: {
        id: true,
        username: true,
        displayName: true,
        lastLoginIp: true,
        bannedAt: true,
        banReason: true,
      },
      orderBy: { bannedAt: 'desc' },
      take: 100,
    }),
    db.banAppeal.count({ where: { status: 'PENDING' } }),
  ]);

  // IP 封禁关联账号：解封前提示是否有账号还挂在这条封禁上
  const ipList = await Promise.all(
    ipBans.map(async (row) => ({
      ...row,
      users: await listUsersByIp(row.ip, 5),
    }))
  );

  // 申诉人身份：按 userId / username 批量补昵称，列表里能看清是谁在申诉
  const appealUserIds = [...new Set(appeals.map((a) => a.userId).filter((v): v is string => Boolean(v)))];
  const appealNames = [
    ...new Set(appeals.map((a) => a.username).filter((v): v is string => Boolean(v))),
  ];
  const relatedUsers =
    appealUserIds.length || appealNames.length
      ? await db.user.findMany({
          where: {
            OR: [
              ...(appealUserIds.length ? [{ id: { in: appealUserIds } }] : []),
              ...(appealNames.length ? [{ username: { in: appealNames } }] : []),
            ],
          },
          select: { id: true, username: true, displayName: true, avatar: true, bannedAt: true },
        })
      : [];
  const userById = new Map(relatedUsers.map((u) => [u.id, u]));
  const userByName = new Map(relatedUsers.map((u) => [u.username, u]));

  return NextResponse.json({
    pendingCount,
    appeals: appeals.map((a) => {
      const account = (a.userId ? userById.get(a.userId) : undefined) || (a.username ? userByName.get(a.username) : undefined);
      return {
        ...a,
        displayName: account?.displayName ?? null,
        accountBanned: Boolean(account?.bannedAt),
        createdAt: a.createdAt.toISOString(),
        handledAt: a.handledAt?.toISOString() ?? null,
        updatedAt: a.updatedAt.toISOString(),
      };
    }),
    ipBans: ipList.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      users: row.users.map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        banned: Boolean(u.bannedAt),
      })),
    })),
    bannedUsers: bannedUsers.map((u) => ({ ...u, bannedAt: u.bannedAt?.toISOString() ?? null })),
  });
}

export async function POST(req: NextRequest) {
  const check = await requirePermission('user:update');
  if (check) return check;

  const session = await auth();
  const operatorId = session?.user?.id ?? null;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const input: Action = parsed.data;

  try {
    switch (input.action) {
      case 'ban-user': {
        const result = await banUserAccount({
          userId: input.userId,
          reason: input.reason || '',
          operatorId,
          alsoIp: input.alsoIp,
        });
        return NextResponse.json({
          ok: true,
          ip: result.ip,
          // 回环地址 / 无登录 IP 时不会写 IP 封禁，前端据此提示
          ipBanned: Boolean(result.ip && (await findActiveIpBan(result.ip))),
        });
      }
      case 'unban-user': {
        const user = await db.user.findUnique({
          where: { id: input.userId },
          select: { id: true, lastLoginIp: true },
        });
        if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });
        await unbanUserAccount(user.id);
        // 解封后若该 IP 仍在封禁中，把关联账号一并返回，前端提示是否连 IP 一起解封
        const ip = normalizeIp(user.lastLoginIp);
        const ipBan = ip ? await findActiveIpBan(ip) : null;
        const related = ipBan ? await listUsersByIp(ip, 10) : [];
        return NextResponse.json({
          ok: true,
          ip: ip || null,
          ipBanned: Boolean(ipBan),
          relatedUsers: related.map((u) => ({
            id: u.id,
            username: u.username,
            displayName: u.displayName,
            banned: Boolean(u.bannedAt),
          })),
        });
      }
      case 'ban-ip': {
        await banIpAddress({ ip: input.ip, reason: input.reason || '', operatorId });
        return NextResponse.json({ ok: true });
      }
      case 'unban-ip': {
        await unbanIpAddress(input.ip);
        return NextResponse.json({ ok: true });
      }
      case 'appeal-approve': {
        const appeal = await db.banAppeal.findUnique({ where: { id: input.appealId } });
        if (!appeal) return NextResponse.json({ error: '申诉不存在' }, { status: 404 });
        // 按申诉人诉求解封：ip 只解 IP、user 只解账号、both 两者都解
        const target = appeal.target === 'ip' || appeal.target === 'user' ? appeal.target : 'both';
        if (target !== 'ip') {
          if (appeal.userId) {
            await unbanUserAccount(appeal.userId);
          } else if (appeal.ip) {
            // 匿名申诉没有账号信息：解封该 IP 下所有处于封禁状态的账号
            const related = await listUsersByIp(appeal.ip, 20);
            for (const row of related) {
              if (row.bannedAt) await unbanUserAccount(row.id);
            }
          }
        }
        if (target !== 'user' && appeal.ip) await unbanIpAddress(appeal.ip);
        const stillBannedIp = target === 'user' && appeal.ip ? Boolean(await findActiveIpBan(appeal.ip)) : false;
        const updated = await db.banAppeal.update({
          where: { id: appeal.id },
          data: {
            status: 'APPROVED',
            reply: mergeReply(
              appeal.reply,
              input.reply || (target === 'ip' ? '申诉已通过 IP 已解封' : target === 'user' ? '申诉已通过 账号已解封' : '申诉已通过 封禁已解除')
            ),
            handledBy: operatorId,
            handledAt: new Date(),
          },
        });
        void notifyAppellant(updated, '申诉已通过 封禁已解除');
        // 只解封账号时，若该 IP 仍在封禁中，前端据此提示是否连 IP 一起解封
        return NextResponse.json({
          ok: true,
          status: updated.status,
          target,
          ip: stillBannedIp ? appeal.ip : null,
          ipBanned: stillBannedIp,
        });
      }
      case 'appeal-reject': {
        const appeal = await db.banAppeal.findUnique({ where: { id: input.appealId } });
        if (!appeal) return NextResponse.json({ error: '申诉不存在' }, { status: 404 });
        await db.banAppeal.update({
          where: { id: appeal.id },
          data: {
            status: 'REJECTED',
            reply: mergeReply(appeal.reply, input.reply),
            handledBy: operatorId,
            handledAt: new Date(),
          },
        });
        void notifyAppellant({ ...appeal, reply: mergeReply(appeal.reply, input.reply) }, '申诉未通过');
        return NextResponse.json({ ok: true, status: 'REJECTED' });
      }
      case 'appeal-reply': {
        const appeal = await db.banAppeal.findUnique({ where: { id: input.appealId } });
        if (!appeal) return NextResponse.json({ error: '申诉不存在' }, { status: 404 });
        // 只留言不改状态：封禁页会展示这条留言
        const reply = mergeReply(appeal.reply, input.reply);
        await db.banAppeal.update({ where: { id: appeal.id }, data: { reply } });
        void notifyAppellant({ ...appeal, reply }, '站长给你留言了');
        return NextResponse.json({ ok: true });
      }
      default:
        return NextResponse.json({ error: '未知操作' }, { status: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : '操作失败';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

/** 留言追加：保留历史对话（站长与申诉人各自带前缀），新的追加在末尾 */
function mergeReply(previous: string | null, next: string): string {
  return appendReply(previous, 'admin', next);
}

/**
 * 通知申诉人：联系方式是邮箱时发邮件，同时给已登录账号写一条站内消息。
 * 申诉人大多处于封禁状态，邮件是唯一能主动触达的渠道；发送失败不影响审核结果。
 */
async function notifyAppellant(
  appeal: { userId: string | null; ip: string | null; contact: string | null; reply: string | null },
  statusText: string
) {
  const reply = appeal.reply || statusText;
  const email = (appeal.contact || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    await notifyContact(
      { scene: 'ban-appeal-result', ip: appeal.ip || '未知', statusText, reply },
      { email }
    ).catch((err) => console.error('[bans] 申诉人邮件发送失败:', err));
  }
  if (appeal.userId) {
    await createInAppNotification({
      userId: appeal.userId,
      type: 'ban-appeal',
      title: `封禁申诉：${statusText}`,
      content: reply.slice(0, 300),
      url: '/banned',
    });
  }
}
