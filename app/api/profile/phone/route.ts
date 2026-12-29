// app/api/profile/phone/route.ts — 当前登录用户绑定 / 更换手机号
// 需要登录：session 由服务端校验，非本人无法操作
// 发送验证码走统一通知层（短信开关 + 服务商由站点设置决定），码 5 分钟有效且校验后一次性消费
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { normalizePhone } from '@/lib/sms';
import { sendVerificationCode, verifyCode } from '@/lib/verification';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { requireStepUp } from '@/lib/step-up';
import { syncLinkContactForUser } from '@/lib/link/contact';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  phone: z.string().min(6, '请填写手机号').max(20),
  code: z.string().max(10).optional(),
});

// POST：向待绑定手机号发送验证码
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  const userId = session.user.id;

  const site = await getSiteSetting();
  if (!site.smsEnabled || site.smsProvider === 'none') {
    return NextResponse.json({ error: '站点暂未开启短信通道' }, { status: 503 });
  }
  if (isRateLimited(`profile-phone:${userId}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const phone = normalizePhone(parsed.data.phone);
  if (!phone) return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });

  const taken = await db.user.findFirst({
    where: { phone, NOT: { id: userId } },
    select: { id: true },
  });
  if (taken) return NextResponse.json({ error: '该手机号已被其他账号使用' }, { status: 409 });

  try {
    const result = await sendVerificationCode({ target: phone, channel: 'PHONE', purpose: 'BIND' });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    return NextResponse.json({ error: message }, { status: message.includes('频繁') ? 429 : 500 });
  }
}

// PUT：校验验证码并保存手机号（所有账号都必须完成短信验证）
export async function PUT(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  const userId = session.user.id;

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const phone = normalizePhone(parsed.data.phone);
  if (!phone) return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });

  const taken = await db.user.findFirst({
    where: { phone, NOT: { id: userId } },
    select: { id: true },
  });
  if (taken) return NextResponse.json({ error: '该手机号已被其他账号使用' }, { status: 409 });

  const code = (parsed.data.code || '').trim();
  if (!code) return NextResponse.json({ error: '请填写短信验证码' }, { status: 400 });
  const valid = await verifyCode({ target: phone, code, channel: 'PHONE', purpose: 'BIND' });
  if (!valid) {
    return NextResponse.json({ error: '验证码不正确或已过期' }, { status: 400 });
  }

  await db.user.update({
    where: { id: userId },
    data: { phone, phoneVerified: new Date() },
  });
  // 已关联归属的友链自动跟随新手机号（有邮箱时仍以邮箱为准）
  void syncLinkContactForUser(userId);
  return NextResponse.json({ ok: true, phone });
}
