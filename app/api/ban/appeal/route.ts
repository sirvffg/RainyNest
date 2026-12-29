// app/api/ban/appeal/route.ts — 封禁申诉提交（匿名）
// 匿名开放原因：被封禁的访客与账号都无法登录，必须在未登录状态下才能提交申诉；
// 接口按 IP 限流 + 人机验证，且只能创建 / 查看自己的申诉（凭证由服务端签发写入 HttpOnly Cookie）。
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { randomUUID } from 'crypto';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getRequestIp, findActiveIpBan, getAppealByToken, getAccountBan, appendReply, APPEAL_COOKIE } from '@/lib/ban';
import { IDENTITY_COOKIE, verifyIdentityToken } from '@/lib/ban-identity';
import { verifyCaptcha, CAPTCHA_COOKIE } from '@/lib/captcha';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { createInAppNotification, getSiteOwnerContact, notifyAdmins } from '@/lib/notify';
import { lookupIp } from '@/lib/geo/ip';

export const runtime = 'nodejs';

const schema = z.object({
  content: z.string().trim().min(10, '申诉说明至少 10 个字').max(1000, '申诉说明最多 1000 字'),
  contact: z.string().trim().max(120).optional().nullable(),
  // 申诉诉求：仅解封 IP / 仅解封账号 / 两者都解封
  target: z.enum(['ip', 'user', 'both']).optional(),
  captcha: z.string().max(20).optional().nullable(),
  turnstileToken: z.string().max(4000).optional().nullable(),
});

/** 读取当前申诉（页面与服务端同源，凭证走 Cookie；也支持用申诉编号查询） */
export async function GET(req: NextRequest) {
  const queryToken = (req.nextUrl.searchParams.get('token') || '').trim();
  const cookieToken = req.cookies.get(APPEAL_COOKIE)?.value || '';
  const token = queryToken || cookieToken;
  if (!token) return NextResponse.json({ appeal: null });

  if (queryToken) {
    // 编号即凭证：UUID 不可枚举，但仍加 IP 限流，避免被用来刷接口
    const ip = await getRequestIp(req);
    if (ip && isRateLimited(`ban-appeal-query:${ip}`, 30, 10 * 60_000)) {
      return NextResponse.json({ error: '查询过于频繁 请稍后再试' }, { status: 429 });
    }
    if (!/^[0-9a-fA-F-]{36}$/.test(queryToken)) {
      return NextResponse.json({ error: '申诉编号格式不正确' }, { status: 400 });
    }
  }

  const appeal = await getAppealByToken(token);
  const res = NextResponse.json({ appeal });
  // 在新设备用编号打开时把凭证写回本机，后续留言继续可用
  if (appeal && queryToken && queryToken !== cookieToken) {
    res.cookies.set(APPEAL_COOKIE, appeal.token, cookieOptions());
  }
  return res;
}

export async function POST(req: NextRequest) {
  const cookieToken = req.cookies.get(APPEAL_COOKIE)?.value || '';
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

  const ip = await getRequestIp(req);
  if (ip && isRateLimited(`ban-appeal:${ip}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: '提交过于频繁 请稍后再试' }, { status: 429 });
  }

  const captchaError = await verifyCaptcha({
    scene: 'ban-appeal',
    token: req.cookies.get(CAPTCHA_COOKIE)?.value,
    input: parsed.data.captcha ?? '',
    turnstileToken: parsed.data.turnstileToken ?? '',
    ip: ip || undefined,
  });
  if (captchaError) {
    return NextResponse.json({ error: captchaError }, { status: 400 });
  }

  // 同一 IP 已有待处理申诉时不再重复创建，避免刷申诉。
  // 但不能把别人的申诉直接回显给同 IP 的其它访客（NAT / 校园网下会串号）：
  // 只有携带原申诉 Cookie，或填写了与原申诉一致的联系方式，才认定为同一人。
  const pending = ip
    ? await db.banAppeal.findFirst({
        where: { ip, status: 'PENDING' },
        select: { token: true, createdAt: true, contact: true },
      })
    : null;
  if (pending) {
    const contactInput = (parsed.data.contact || '').trim().toLowerCase();
    const sameOwner =
      pending.token === cookieToken ||
      Boolean(contactInput && pending.contact && pending.contact.toLowerCase() === contactInput);
    if (!sameOwner) {
      return NextResponse.json(
        {
          error: '该网络下已有待处理申诉 请用提交时的设备打开 或用申诉编号查询进度',
          code: 'APPEAL_PENDING_ON_IP',
        },
        { status: 409 }
      );
    }
    const appeal = await getAppealByToken(pending.token);
    const res = NextResponse.json(
      { error: '你已提交过申诉 请等待处理结果', appeal },
      { status: 409 }
    );
    res.cookies.set(APPEAL_COOKIE, pending.token, cookieOptions());
    return res;
  }

  // 账号身份只认登录会话：不接受表单里自称的用户名，避免冒名关联
  let userId: string | null = null;
  let username: string | null = null;
  // 账号被封禁时的原因，作为申诉记录的封禁原因快照
  let accountBanReason: string | null = null;
  try {
    const session = await auth();
    // 被封 IP 无法走正常登录，改用封禁页专用登录签发的身份 Cookie
    const sessionUserId =
      session?.user?.id || verifyIdentityToken(req.cookies.get(IDENTITY_COOKIE)?.value);
    if (sessionUserId) {
      const self = await db.user.findUnique({
        where: { id: sessionUserId },
        select: { id: true, username: true, bannedAt: true, banReason: true, banExpiresAt: true },
      });
      if (self) {
        // 身份已经过密码 / 验证码验证，登录申诉一律关联账号：
        // 只封 IP 时账号本身没被封，同样要关联，回复才能发到账号邮箱并让后台认人
        userId = self.id;
        username = self.username;
        if (self.bannedAt && (!self.banExpiresAt || self.banExpiresAt > new Date())) {
          accountBanReason = self.banReason;
        }
      }
    }
  } catch { /* 会话解析失败按匿名处理 */ }

  const ban = ip ? await findActiveIpBan(ip) : null;
  // IP 归属地快照：后台列表直接展示，不必再逐条解析
  let location: string | null = null;
  try {
    const geo = await lookupIp(ip);
    location = geo.internal ? '内网' : geo.location;
  } catch { /* 解析失败不影响提交 */ }

  const token = randomUUID();
  const now = new Date();
  const created = await db.banAppeal.create({
    data: {
      token,
      ip: ip || null,
      userId,
      username,
      contact: (parsed.data.contact || '').trim() || null,
      content: parsed.data.content,
      banReason: ban?.reason || accountBanReason || null,
      location,
      target: parsed.data.target || 'both',
      createdAt: now,
    },
  });

  // 通知站长：站内消息（站长在后台消息中心即可看到并处理）
  try {
    const owner = await getSiteOwnerContact();
    if (owner.userId) {
      await createInAppNotification({
        userId: owner.userId,
        type: 'ban-appeal',
        title: '收到新的封禁申诉',
        content: `IP：${ip || '未知'}\n账号：${username || '未登录访客'}\n封禁原因：${ban?.reason || '未填写'}\n申诉内容：${parsed.data.content.slice(0, 300)}`,
        url: '/console/system/bans',
      });
    }
  } catch (err) {
    console.error('[ban-appeal] 站长通知失败:', err);
  }

  // 邮件提醒站长：站长未配置邮箱或关闭邮件通道时内部自动跳过，不影响申诉提交
  void notifyAdmins({
    scene: 'ban-appeal',
    ip: ip || '未知',
    account: username || '未登录访客',
    reason: ban?.reason || '未填写',
    content: parsed.data.content.slice(0, 300),
  }).catch((err) => console.error('[ban-appeal] 站长邮件发送失败:', err));

  const res = NextResponse.json({
    appeal: {
      id: created.id,
      token: created.token,
      ip: created.ip,
      username: created.username,
      content: created.content,
      contact: created.contact,
      status: created.status,
      reply: created.reply,
      target: created.target,
      banReason: created.banReason,
      location: created.location,
      createdAt: created.createdAt.toISOString(),
      handledAt: null,
    },
  });
  res.cookies.set(APPEAL_COOKIE, token, cookieOptions());
  return res;
}

/** 申诉人追加留言：凭证走 Cookie，只能回复自己的申诉 */
export async function PUT(req: NextRequest) {
  const token = req.cookies.get(APPEAL_COOKIE)?.value || '';
  const appeal = token ? await db.banAppeal.findUnique({ where: { token } }) : null;
  if (!appeal) return NextResponse.json({ error: '申诉不存在或已过期' }, { status: 404 });

  const ip = await getRequestIp(req);
  if (ip && isRateLimited(`ban-appeal-reply:${ip}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '回复过于频繁 请稍后再试' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const content = typeof (body as { content?: unknown })?.content === 'string'
    ? ((body as { content: string }).content || '').trim()
    : '';
  if (content.length < 2) return NextResponse.json({ error: '回复内容至少 2 个字' }, { status: 400 });
  if (content.length > 500) return NextResponse.json({ error: '回复内容最多 500 字' }, { status: 400 });

  // 驳回后再次回复视为重新申诉；
  // 已通过但封禁实际没有解除（只解了 IP 而账号仍在封、或换了网络）同样回到待处理，避免用户卡在已通过状态
  let stillBanned = false;
  if (appeal.status === 'APPROVED') {
    const ipBan = appeal.ip ? await findActiveIpBan(appeal.ip) : null;
    const accountBan = appeal.userId ? await getAccountBan(appeal.userId) : null;
    stillBanned = Boolean(ipBan || accountBan?.banned);
  }
  const reopen = appeal.status === 'REJECTED' || (appeal.status === 'APPROVED' && stillBanned);

  const updated = await db.banAppeal.update({
    where: { id: appeal.id },
    data: {
      reply: appendReply(appeal.reply, 'user', content),
      ...(reopen ? { status: 'PENDING', handledAt: null, handledBy: null } : {}),
    },
  });

  // 通知站长有新回复
  try {
    const owner = await getSiteOwnerContact();
    if (owner.userId) {
      await createInAppNotification({
        userId: owner.userId,
        type: 'ban-appeal',
        title: '封禁申诉有新回复',
        content: `${updated.username ? `@${updated.username}` : '未登录访客'}：${content.slice(0, 300)}`,
        url: '/console/system/bans',
      });
    }
  } catch (err) {
    console.error('[ban-appeal] 回复通知失败:', err);
  }
  void notifyAdmins({
    scene: 'ban-appeal',
    ip: updated.ip || '未知',
    account: updated.username ? `@${updated.username}` : '未登录访客',
    reason: updated.banReason || '未填写',
    content: `申诉人回复：${content.slice(0, 300)}`,
  }).catch((err) => console.error('[ban-appeal] 回复邮件发送失败:', err));

  return NextResponse.json({ appeal: await getAppealByToken(updated.token) });
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
    secure: process.env.NODE_ENV === 'production',
  };
}
