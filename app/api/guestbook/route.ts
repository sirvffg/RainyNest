// app/api/guestbook/route.ts — 留言板：公开列表 / 发表留言
// 独立于评论系统：只读写 GuestbookEntry，不挂 Comment，也不复用评论列表与提交逻辑。
// 匿名开放原因：留言板面向未登录访客，提交接口按 IP 限流并校验人机验证与站点开关。
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { CAPTCHA_COOKIE, verifyCaptcha } from '@/lib/captcha';
import { resolveClientIp } from '@/lib/comment/ip';
import { resolveIpLocation } from '@/lib/comment/location';
import { isRateLimited } from '@/lib/comment/rate-limit';
import {
  GUESTBOOK_GUEST_COOKIE,
  GUESTBOOK_MAX_CONTENT,
  hashGuestbookGuestId,
  isGuestbookEnabled,
  isValidGuestbookGuestId,
  newGuestbookGuestId,
  normalizeGuestbookWebsite,
  readGuestbookGuestHash,
} from '@/lib/guestbook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_PAGE_SIZE = 50;

function clampInt(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = parseInt(value || '', 10);
  const n = Number.isFinite(parsed) ? parsed : fallback;
  return Math.min(max, Math.max(min, n));
}

// 公开列表：只返回已通过的留言（不含邮箱 / IP 等隐私字段）
export async function GET(req: NextRequest) {
  const site = await getSiteSetting();
  const page = clampInt(req.nextUrl.searchParams.get('page'), 1, 1, 9999);
  const size = clampInt(req.nextUrl.searchParams.get('size'), 10, 1, MAX_PAGE_SIZE);

  if (!isGuestbookEnabled(site)) {
    return NextResponse.json({ enabled: false, items: [], total: 0, page, size, totalPages: 1 });
  }

  const session = await auth();
  const guestHash = readGuestbookGuestHash(req.cookies.get(GUESTBOOK_GUEST_COOKIE)?.value);
  const where = { status: 'APPROVED' };

  const [total, rows] = await Promise.all([
    db.guestbookEntry.count({ where }),
    db.guestbookEntry.findMany({
      where,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * size,
      take: size,
      select: {
        id: true,
        userId: true,
        guestId: true,
        nickname: true,
        website: true,
        content: true,
        pinned: true,
        reply: true,
        repliedAt: true,
        createdAt: true,
      },
    }),
  ]);

  // 站长留言要在前台挂站长标：GuestbookEntry 不建用户外键，单独查一次站长 id
  const authorIds = [...new Set(rows.map((row) => row.userId).filter((id): id is string => Boolean(id)))];
  const ownerIds = new Set(
    authorIds.length
      ? (await db.user.findMany({ where: { id: { in: authorIds }, siteOwner: true }, select: { id: true } })).map(
          (u) => u.id
        )
      : []
  );

  const userId = session?.user?.id;
  const items = rows.map(({ userId: ownerId, guestId, ...row }) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    repliedAt: row.repliedAt ? row.repliedAt.toISOString() : null,
    siteOwner: Boolean(ownerId && ownerIds.has(ownerId)),
    // 本人可删除：登录账号匹配，或匿名留言者的 cookie 哈希匹配
    owner: Boolean(
      (ownerId && userId && ownerId === userId) || (guestId && guestHash && guestId === guestHash)
    ),
  }));

  return NextResponse.json({
    enabled: true,
    items,
    total,
    page,
    size,
    totalPages: Math.max(1, Math.ceil(total / size)),
    allowAnonymous: site.guestbookAllowAnonymous !== false,
    viewer: {
      loggedIn: Boolean(session?.user),
      name: session?.user?.name || session?.user?.username || null,
      canManage: hasPermission(session, 'guestbook:edit:all'),
    },
  });
}

const createSchema = z.object({
  nickname: z.string().max(24).optional(),
  email: z.string().max(160).optional(),
  website: z.string().max(300).optional(),
  content: z.string().min(1, '留言内容不能为空').max(GUESTBOOK_MAX_CONTENT),
  captchaCode: z.string().max(20).optional(),
  captchaToken: z.string().max(4000).optional(),
});

export async function POST(req: NextRequest) {
  const site = await getSiteSetting();
  // 站点开关在服务端兜底：关闭后不能只靠前台隐藏表单
  if (!isGuestbookEnabled(site)) {
    return NextResponse.json({ error: '留言板已关闭' }, { status: 403 });
  }

  const session = await auth();
  const ip = resolveClientIp(req.headers, site) || '127.0.0.1';

  // 关闭匿名留言后，未登录访客一律拒绝（不能只靠前台隐藏表单）
  if (site.guestbookAllowAnonymous === false && !session?.user?.id) {
    return NextResponse.json({ error: '请先登录后再留言' }, { status: 401 });
  }

  // 频率限制：匿名更严格
  if (isRateLimited(`guestbook:${session?.user?.id || ip}`, session?.user?.id ? 10 : 3, 10 * 60_000)) {
    return NextResponse.json({ error: '留言太频繁 请稍后再试' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const content = parsed.data.content.trim();
  if (!content) return NextResponse.json({ error: '留言内容不能为空' }, { status: 400 });

  const nickname =
    (parsed.data.nickname || '').trim() ||
    (session?.user?.name || session?.user?.username || '').trim();
  if (!nickname) return NextResponse.json({ error: '请填写昵称' }, { status: 400 });

  const email = (parsed.data.email || '').trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return NextResponse.json({ error: '请填写有效的邮箱' }, { status: 400 });
  }
  const website = normalizeGuestbookWebsite(parsed.data.website);

  // 人机验证：场景 guestbook 在 lib/captcha 注册，开关关闭时自动放行
  const captchaError = await verifyCaptcha({
    scene: 'guestbook',
    token: req.cookies.get(CAPTCHA_COOKIE)?.value,
    input: parsed.data.captchaCode,
    turnstileToken: parsed.data.captchaToken,
    ip,
  });
  if (captchaError) return NextResponse.json({ error: captchaError }, { status: 400 });

  // 匿名访客身份：cookie 原文写回前端，数据库只存哈希，用于删除自己的留言
  let guestIdHash: string | null = null;
  let guestCookie: string | null = null;
  if (!session?.user?.id) {
    const existing = req.cookies.get(GUESTBOOK_GUEST_COOKIE)?.value || '';
    const raw = isValidGuestbookGuestId(existing) ? existing : newGuestbookGuestId();
    if (raw !== existing) guestCookie = raw;
    guestIdHash = hashGuestbookGuestId(raw);
  }

  // 审核：开启先审后发时新留言为待审核，超级管理员免审
  const isSuperAdmin =
    Array.isArray(session?.user?.permissions) && session!.user.permissions.includes('*');
  const status =
    site.guestbookModeration && !isSuperAdmin ? ('PENDING' as const) : ('APPROVED' as const);

  const entry = await db.guestbookEntry.create({
    data: {
      userId: session?.user?.id ?? null,
      nickname,
      email: email || null,
      website,
      guestId: guestIdHash,
      content,
      status,
      ip,
      userAgent: req.headers.get('user-agent') || null,
      ipLocation: await resolveIpLocation(ip),
    },
    select: { id: true, status: true },
  });

  revalidatePath('/guestbook');

  const res = NextResponse.json(
    { id: entry.id, status: entry.status, pending: entry.status === 'PENDING' },
    { status: 201 }
  );
  res.cookies.delete(CAPTCHA_COOKIE);
  if (guestCookie) {
    res.cookies.set(GUESTBOOK_GUEST_COOKIE, guestCookie, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
      secure: process.env.NODE_ENV === 'production',
    });
  }
  return res;
}
