// app/api/console/bans/route.ts — 封禁管理：封禁 / 解封账号与 IP、审核申诉、给申诉人留言
// 全部写操作都在服务端校验 user:update 权限（不依赖前端隐藏按钮）
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { createInAppNotification, notifyContact, notifyUser } from '@/lib/notify';
import { getSiteSetting } from '@/lib/site';
import {
  appendReply,
  banIpAddress,
  banUserAccount,
  findActiveIpBan,
  listUsersByIp,
  logBanAction,
  isLoopbackIp,
  normalizeIp,
  purgeExpiredIpBans,
  resolveStaleIpAppeals,
  unbanIpAddress,
  unbanUserAccount,
} from '@/lib/ban';

export const runtime = 'nodejs';

/** 封禁时长：0 / 不传表示永久，其余按天数换算到期时间 */
function resolveExpiry(days?: number): Date | null {
  if (!days || days <= 0) return null;
  const safe = Math.min(3650, Math.max(1, Math.round(days)));
  return new Date(Date.now() + safe * 24 * 60 * 60 * 1000);
}

const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ban-user'),
    userId: z.string().min(1),
    // 封禁原因选填
    reason: z.string().trim().max(200).optional(),
    alsoIp: z.boolean().optional(),
    // 管理员勾选要一起封禁的 IP（可多个），优先于 alsoIp
    ips: z.array(z.string().trim().min(3)).max(10).optional(),
    // 封禁天数：0 / 不传为永久
    durationDays: z.number().int().min(0).max(3650).optional(),
  }),
  z.object({ action: z.literal('unban-user'), userId: z.string().min(1) }),
  z.object({
    action: z.literal('ban-ip'),
    ip: z.string().trim().min(3),
    // 封禁原因选填
    reason: z.string().trim().max(200).optional(),
    durationDays: z.number().int().min(0).max(3650).optional(),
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
  // 已处理完的申诉记录可以删除，待处理的不允许（先通过或驳回）
  z.object({ action: z.literal('appeal-delete'), appealId: z.string().min(1) }),
]);

type Action = z.infer<typeof schema>;

/** 封禁概览：待处理申诉、IP 封禁、被封账号、最近操作日志 */
export async function GET(req: NextRequest) {
  const check = await requirePermission('user:update');
  if (check) return check;

  const sp = req.nextUrl.searchParams;
  const status = sp.get('status') || '';
  const q = (sp.get('q') || '').trim();
  // 四块列表各自分页，单页条数统一
  const PAGE_SIZE = 10;
  const pageOf = (key: string) => Math.max(1, parseInt(sp.get(key) || '1', 10) || 1);
  const page = pageOf('page');
  const ipPage = pageOf('ipPage');
  const userPage = pageOf('userPage');
  const logPage = pageOf('logPage');

  // 先清理已到期的封禁，避免后台把已失效的记录当成生效中
  await purgeExpiredIpBans();
  await db.user
    .updateMany({
      where: { bannedAt: { not: null }, banExpiresAt: { lte: new Date() } },
      data: { bannedAt: null, banReason: null, bannedBy: null, banExpiresAt: null },
    })
    .catch(() => {});

  // IP 已到期 / 已解封的申诉自动结案，避免管理员处理一堆没有可解封对象的待办
  await resolveStaleIpAppeals().catch(() => {});
  // 封禁弹窗：列出该账号关联的多个 IP，供管理员勾选要一起封禁的
  const userIpsFor = sp.get('userIps');
  if (userIpsFor) {
    const [user, logs] = await Promise.all([
      db.user.findUnique({ where: { id: userIpsFor }, select: { lastLoginIp: true } }),
      db.loginLog.findMany({
        where: { userId: userIpsFor, ip: { not: null } },
        select: { ip: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    ]);
    const seen = new Map<string, { ip: string; lastSeenAt: string }>();
    const pushIp = (raw: string | null, at: Date) => {
      const ip = normalizeIp(raw);
      if (!ip || isLoopbackIp(ip) || seen.has(ip)) return;
      seen.set(ip, { ip, lastSeenAt: at.toISOString() });
    };
    // 最近登录 IP 排在最前，前端默认勾选它
    if (user?.lastLoginIp) pushIp(user.lastLoginIp, new Date());
    for (const row of logs) pushIp(row.ip, row.createdAt);
    const list = [...seen.values()].slice(0, 8);
    const bannedRows = list.length
      ? await db.ipBan.findMany({ where: { ip: { in: list.map((item) => item.ip) } }, select: { ip: true } })
      : [];
    const bannedSet = new Set(bannedRows.map((row) => row.ip));
    return NextResponse.json({
      ips: list.map((item) => ({ ...item, banned: bannedSet.has(item.ip) })),
    });
  }

  const statusWhere =
    status === 'PENDING' || status === 'APPROVED' || status === 'REJECTED' ? { status } : {};
  const appealWhere = q
    ? {
        ...statusWhere,
        OR: [
          { content: { contains: q } },
          { username: { contains: q } },
          { ip: { contains: q } },
          { contact: { contains: q } },
        ],
      }
    : statusWhere;
  const ipWhere = q ? { OR: [{ ip: { contains: q } }, { reason: { contains: q } }] } : {};
  const userWhere = {
    bannedAt: { not: null },
    ...(q
      ? {
          OR: [
            { username: { contains: q } },
            { displayName: { contains: q } },
            { lastLoginIp: { contains: q } },
          ],
        }
      : {}),
  };
  const logWhere = q
    ? {
        OR: [
          { targetName: { contains: q } },
          { target: { contains: q } },
          { reason: { contains: q } },
        ],
      }
    : {};

  const [
    total,
    appeals,
    ipTotal,
    ipBans,
    userTotal,
    bannedUsers,
    logTotal,
    logs,
    pendingCount,
  ] = await Promise.all([
    db.banAppeal.count({ where: appealWhere }),
    db.banAppeal.findMany({
      where: appealWhere,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.ipBan.count({ where: ipWhere }),
    db.ipBan.findMany({
      where: ipWhere,
      orderBy: { createdAt: 'desc' },
      skip: (ipPage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.user.count({ where: userWhere }),
    db.user.findMany({
      where: userWhere,
      select: {
        id: true,
        username: true,
        displayName: true,
        lastLoginIp: true,
        bannedAt: true,
        banReason: true,
        banExpiresAt: true,
      },
      orderBy: { bannedAt: 'desc' },
      skip: (userPage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.banLog.count({ where: logWhere }),
    db.banLog.findMany({
      where: logWhere,
      orderBy: { createdAt: 'desc' },
      skip: (logPage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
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
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
            bannedAt: true,
            lastLoginIp: true,
          },
        })
      : [];
  const userById = new Map(relatedUsers.map((u) => [u.id, u]));
  const userByName = new Map(relatedUsers.map((u) => [u.username, u]));
  // 申诉对应的生效 IP 封禁：申诉提交 IP + 关联账号最近登录 IP，管理员能直接看到封的是哪个 IP
  const appealIpCandidates = [
    ...new Set(
      appeals
        .flatMap((a) => {
          const account =
            (a.userId ? userById.get(a.userId) : undefined) ||
            (a.username ? userByName.get(a.username) : undefined);
          return [normalizeIp(a.ip), normalizeIp(account?.lastLoginIp)];
        })
        .filter((v): v is string => Boolean(v)),
    ),
  ];
  const activeIpRows = appealIpCandidates.length
    ? await db.ipBan.findMany({
        where: {
          ip: { in: appealIpCandidates },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        select: { ip: true },
      })
    : [];
  const activeIpSet = new Set(activeIpRows.map((row) => row.ip));
  const bannedIpsOf = (a: (typeof appeals)[number]) => {
    const account =
      (a.userId ? userById.get(a.userId) : undefined) ||
      (a.username ? userByName.get(a.username) : undefined);
    return [...new Set([normalizeIp(a.ip), normalizeIp(account?.lastLoginIp)])].filter(
      (ip): ip is string => Boolean(ip && activeIpSet.has(ip))
    );
  };

  return NextResponse.json({
    pendingCount,
    appeals: {
      total,
      page,
      size: PAGE_SIZE,
      items: appeals.map((a) => {
        const account = (a.userId ? userById.get(a.userId) : undefined) || (a.username ? userByName.get(a.username) : undefined);
        return {
          ...a,
          displayName: account?.displayName ?? null,
          accountBanned: Boolean(account?.bannedAt),
          bannedIps: bannedIpsOf(a),
          createdAt: a.createdAt.toISOString(),
          handledAt: a.handledAt?.toISOString() ?? null,
          updatedAt: a.updatedAt.toISOString(),
        };
      }),
    },
    ipBans: {
      total: ipTotal,
      page: ipPage,
      size: PAGE_SIZE,
      items: ipList.map((row) => ({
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
    },
    bannedUsers: {
      total: userTotal,
      page: userPage,
      size: PAGE_SIZE,
      items: bannedUsers.map((u) => ({
        ...u,
        bannedAt: u.bannedAt?.toISOString() ?? null,
        banExpiresAt: u.banExpiresAt ? u.banExpiresAt.toISOString() : null,
      })),
    },
    logs: {
      total: logTotal,
      page: logPage,
      size: PAGE_SIZE,
      items: logs.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      })),
    },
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
        const expiresAt = resolveExpiry(input.durationDays);
        const result = await banUserAccount({
          userId: input.userId,
          reason: input.reason || '',
          operatorId,
          // 默认不连带封 IP：lastLoginIp 可能是 NAT / 反代出口，一封会误伤大量无关访客
          alsoIp: input.alsoIp ?? false,
          ipList: input.ips,
          expiresAt,
        });
        // 封禁通知：让用户在下次尝试登录前就知道原因与申诉方式
        void notifyBannedUser({
          userId: result.banUserId,
          reason: input.reason || '',
          expiresAt: result.expiresAt,
        });
        return NextResponse.json({
          ok: true,
          ip: result.ip,
          ips: result.ips,
          expiresAt: result.expiresAt ? result.expiresAt.toISOString() : null,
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
        await unbanUserAccount(user.id, operatorId);
        // 解封后若该 IP 仍在封禁中，把关联账号一并返回，前端提示是否连 IP 一起解封
        const ip = normalizeIp(user.lastLoginIp);
        const ipBan = ip ? await findActiveIpBan(ip) : null;
        const related = ipBan ? await listUsersByIp(ip, 10) : [];
        // 直接解封同样告知本人：站内消息 + 账号邮箱
        void notifyUnban({
          userIds: [user.id],
          ip,
          statusText: '账号已解封',
          reply: '站长已解除你的账号封禁 现在可以正常登录访问本站',
          url: '/',
        });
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
        await banIpAddress({
          ip: input.ip,
          reason: input.reason || '',
          operatorId,
          expiresAt: resolveExpiry(input.durationDays),
        });
        return NextResponse.json({ ok: true });
      }
      case 'unban-ip': {
        // 只通知该 IP 下仍被封禁的账号：普通访客没有站内消息，避免群发骚扰
        const ip = normalizeIp(input.ip);
        const affected = ip
          ? await db.user.findMany({
              where: { lastLoginIp: ip, bannedAt: { not: null } },
              select: { id: true },
              take: 20,
            })
          : [];
        await unbanIpAddress(input.ip, operatorId);
        // 解封后把「仅解封 IP」的待处理申诉自动结案
        await resolveStaleIpAppeals();
        void notifyUnban({
          userIds: affected.map((u) => u.id),
          ip,
          statusText: 'IP 访问限制已解除',
          reply: '站长已解除你所在 IP 的访问限制 账号封禁状态可在申诉页查看',
          url: '/banned',
        });
        return NextResponse.json({ ok: true });
      }
      case 'appeal-approve': {
        const appeal = await db.banAppeal.findUnique({ where: { id: input.appealId } });
        if (!appeal) return NextResponse.json({ error: '申诉不存在' }, { status: 404 });
        // 按申诉人诉求解封：ip 只解 IP、user 只解账号、both 两者都解
        const target = appeal.target === 'ip' || appeal.target === 'user' ? appeal.target : 'both';
        if (target !== 'ip') {
          if (appeal.userId) {
            await unbanUserAccount(appeal.userId, operatorId);
          } else if (appeal.ip) {
            // 匿名申诉没有账号信息：解封该 IP 下所有处于封禁状态的账号
            const related = await listUsersByIp(appeal.ip, 20);
            for (const row of related) {
              if (row.bannedAt) await unbanUserAccount(row.id, operatorId);
            }
          }
        }
        if (target !== 'user' && appeal.ip) await unbanIpAddress(appeal.ip, operatorId);
        const stillBannedIp = target === 'user' && appeal.ip ? Boolean(await findActiveIpBan(appeal.ip)) : false;
        const approvedText =
          target === 'ip'
            ? '申诉已通过 IP 已解封'
            : target === 'user'
              ? '申诉已通过 账号已解封'
              : '申诉已通过 封禁已解除';
        const updated = await db.banAppeal.update({
          where: { id: appeal.id },
          data: {
            status: 'APPROVED',
            reply: mergeReply(appeal.reply, input.reply || approvedText),
            handledBy: operatorId,
            handledAt: new Date(),
          },
        });
        await logBanAction({
          action: 'appeal-approve',
          targetType: appeal.ip ? 'ip' : 'user',
          target: appeal.ip || appeal.userId || appeal.id,
          targetName: appeal.username ? `@${appeal.username}` : appeal.ip,
          reason: input.reply || approvedText,
          operatorId,
        });
        void notifyAppellant(updated, approvedText);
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
        await logBanAction({
          action: 'appeal-reject',
          targetType: appeal.ip ? 'ip' : 'user',
          target: appeal.ip || appeal.userId || appeal.id,
          targetName: appeal.username ? `@${appeal.username}` : appeal.ip,
          reason: input.reply,
          operatorId,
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
      case 'appeal-delete': {
        const appeal = await db.banAppeal.findUnique({ where: { id: input.appealId } });
        if (!appeal) return NextResponse.json({ error: '申诉不存在' }, { status: 404 });
        if (appeal.status === 'PENDING') {
          return NextResponse.json({ error: '待处理的申诉不能删除 请先通过或驳回' }, { status: 400 });
        }
        await db.banAppeal.delete({ where: { id: appeal.id } });
        // 记录删除动作：记录本身没了，但审计日志要能追溯谁删了什么
        await logBanAction({
          action: 'appeal-delete',
          targetType: appeal.ip ? 'ip' : 'user',
          target: appeal.ip || appeal.userId || appeal.id,
          targetName: appeal.username ? `@${appeal.username}` : appeal.ip,
          reason: `删除${appeal.status === 'APPROVED' ? '已通过' : '已驳回'}申诉`,
          operatorId,
        });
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
 * 封禁通知：站内消息 + 账号邮箱，说明原因、到期时间与申诉入口。
 * 通知失败不影响封禁结果。
 */
async function notifyBannedUser(options: { userId: string; reason: string; expiresAt: Date | null }) {
  try {
    const site = await getSiteSetting();
    const deadline = options.expiresAt
      ? `到期时间：${options.expiresAt.toLocaleString('zh-CN', { hour12: false })}`
      : '本次为永久封禁';
    const reply = `原因：${options.reason || '未填写'}\n${deadline}\n如有疑问可在封禁申诉页提交申诉`;
    const user = await db.user.findUnique({ where: { id: options.userId }, select: { email: true } });
    const email = (user?.email || '').trim();
    if (email) {
      await notifyUser(
        {
          scene: 'ban-appeal-result',
          ip: '账号封禁',
          statusText: '你的账号已被封禁',
          reply,
          appealUrl: `${site.url}/banned`,
        },
        { userId: options.userId, email }
      ).catch((err) => console.error('[bans] 封禁通知邮件发送失败:', err));
    }
    await createInAppNotification({
      userId: options.userId,
      type: 'ban-appeal',
      title: '账号封禁通知',
      content: reply,
      url: '/banned',
    });
  } catch (err) {
    console.error('[bans] 封禁通知失败:', err);
  }
}

/**
 * 直接解封的通知：给账号写站内消息，并按用户通知偏好发邮件。
 * 与申诉审核不同，这里没有申诉联系方式，只能按账号邮箱发送；失败不影响解封结果。
 */
async function notifyUnban(options: {
  userIds: string[];
  ip: string | null;
  statusText: string;
  reply: string;
  url: string;
}) {
  if (!options.userIds.length) return;
  try {
    const site = await getSiteSetting();
    const users = await db.user.findMany({
      where: { id: { in: options.userIds } },
      select: { id: true, email: true },
    });
    for (const user of users) {
      const email = (user.email || '').trim();
      if (email) {
        await notifyUser(
          {
            scene: 'ban-appeal-result',
            ip: options.ip || '未知',
            statusText: options.statusText,
            reply: options.reply,
            appealUrl: `${site.url}${options.url}`,
          },
          { userId: user.id, email }
        ).catch((err) => console.error('[bans] 解封邮件发送失败:', err));
      }
      await createInAppNotification({
        userId: user.id,
        type: 'ban-appeal',
        title: `封禁申诉：${options.statusText}`,
        content: options.reply,
        url: options.url,
      });
    }
  } catch (err) {
    console.error('[bans] 解封通知失败:', err);
  }
}

/**
 * 通知申诉人：优先用申诉时填写的邮箱，没有填则退回账号邮箱（登录后申诉的账号本身就有邮箱）。
 * 申诉人大多处于封禁状态，邮件是唯一能主动触达的渠道；发送失败不影响审核结果。
 */
async function notifyAppellant(
  appeal: { userId: string | null; ip: string | null; contact: string | null; reply: string | null },
  statusText: string
) {
  const reply = appeal.reply || statusText;
  const message = { scene: 'ban-appeal-result' as const, ip: appeal.ip || '未知', statusText, reply };
  const contact = (appeal.contact || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
    await notifyContact(message, { email: contact }).catch((err) =>
      console.error('[bans] 申诉人邮件发送失败:', err)
    );
  } else if (appeal.userId) {
    // 没填联系方式但申诉关联了账号：用账号邮箱发，按用户自己的通知偏好判断
    const user = await db.user.findUnique({
      where: { id: appeal.userId },
      select: { email: true },
    });
    const email = (user?.email || '').trim();
    if (email) {
      await notifyUser(message, { userId: appeal.userId, email }).catch((err) =>
        console.error('[bans] 申诉人账号邮件发送失败:', err)
      );
    }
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
