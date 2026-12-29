// app/api/ban/login/route.ts — 封禁页专用登录
// 被封 IP 的整站拦截包含 /signin 与 /api/auth/*，被封账号也无法走正常登录，
// 因此这里提供仅用于申诉身份识别的登录：校验密码后只签发申诉身份 Cookie，不建立站点会话
// 通行限制：必须在进入 /banned 时由中间件签发的 rn_ban_gate 凭证下调用，直接裸调一律 403。
// 失败限制：密码错 1 次即锁定该 IP 30 分钟，累计 3 次写入 30 分钟临时 IP 封禁。
import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db } from '@/lib/prisma';
import { resolveUserIdByIdentifier } from '@/lib/user-lookup';
import { getRequestIp } from '@/lib/ban';
import { clearLoginFailures, getLoginLock, recordLoginFailure } from '@/lib/ban-login-guard';
import {
  GATE_COOKIE,
  IDENTITY_COOKIE,
  IDENTITY_COOKIE_OPTIONS,
  issueIdentityToken,
  verifyGateToken,
} from '@/lib/ban-identity';

const schema = z.object({
  username: z.string().trim().min(1, '请输入用户名').max(120),
  password: z.string().min(1, '请输入密码').max(200),
});

export async function POST(req: NextRequest) {
  // 通行凭证：没有先打开申诉页就拿不到，用来挡住对登录接口的直接调用
  if (!verifyGateToken(req.cookies.get(GATE_COOKIE)?.value)) {
    return NextResponse.json({ error: '请先打开封禁申诉页后再登录' }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数不合法' }, { status: 400 });
  }

  const ip = await getRequestIp(req);
  const lock = getLoginLock(ip);
  if (lock.locked) {
    return NextResponse.json({ error: `登录已锁定 请 ${lock.minutes} 分钟后再试` }, { status: 429 });
  }

  const userId = await resolveUserIdByIdentifier(parsed.data.username);
  const user = userId
    ? await db.user.findUnique({
        where: { id: userId },
        select: { id: true, username: true, displayName: true, status: true, bannedAt: true, banExpiresAt: true, passwordHash: true },
      })
    : null;
  const valid = user?.passwordHash ? await bcrypt.compare(parsed.data.password, user.passwordHash) : false;

  if (!user || !valid) {
    const result = await recordLoginFailure(ip);
    return NextResponse.json(
      {
        error: result.banned
          ? `密码错误累计 ${result.count} 次 该 IP 已被临时封禁 ${result.minutes} 分钟`
          : result.locked
            ? `用户名或密码不正确 该 IP 已锁定 ${result.minutes} 分钟`
            : '用户名或密码不正确 连续多次错误会临时锁定该 IP',
        minutes: result.minutes,
        banned: result.banned,
      },
      { status: 429 }
    );
  }
  if (user.status !== 'ENABLED') {
    return NextResponse.json({ error: '该账号已被禁用 请使用其他方式联系站长' }, { status: 403 });
  }

  clearLoginFailures(ip);
  const res = NextResponse.json({
    ok: true,
    user: {
      username: user.username,
      displayName: user.displayName,
      banned: Boolean(user.bannedAt && (!user.banExpiresAt || user.banExpiresAt > new Date())),
    },
  });
  res.cookies.set(IDENTITY_COOKIE, issueIdentityToken(user.id), IDENTITY_COOKIE_OPTIONS);
  return res;
}
