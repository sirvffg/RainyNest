// app/api/auth/register/route.ts — 用户注册（支持手机号短信验证码）
import { NextResponse } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { normalizePhone } from '@/lib/sms';
import { verifyCode } from '@/lib/verification';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const registerSchema = z.object({
  username: z
    .string()
    .min(3, '用户名至少 3 个字符')
    .max(20, '用户名最长 20 个字符')
    .regex(/^[a-zA-Z0-9_-]+$/, '用户名只能包含字母 数字 下划线 连字符'),
  email: z.string().email('邮箱格式不正确').max(100),
  displayName: z.string().trim().min(1, '昵称不能为空').max(30).optional(),
  password: z.string().min(6, '密码至少 6 位').max(72),
  phone: z.string().max(20).optional(),
  phoneCode: z.string().max(10).optional(),
});

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const { username, email, password } = parsed.data;
  const displayName = parsed.data.displayName?.trim() || username;
  const site = await getSiteSetting();

  // 手机号：站点开启「注册需手机验证」或用户主动填写时，必须完成短信验证码校验
  const rawPhone = (parsed.data.phone || '').trim();
  let phone: string | null = null;
  if (rawPhone || site.registerRequirePhone) {
    phone = normalizePhone(rawPhone);
    if (!phone) {
      return NextResponse.json({ error: '请填写正确的手机号' }, { status: 400 });
    }
    if (!site.smsEnabled || site.smsProvider === 'none') {
      return NextResponse.json({ error: '站点暂未开启短信通道 无法完成手机验证' }, { status: 503 });
    }
    const phoneTaken = await db.user.findFirst({ where: { phone }, select: { id: true } });
    if (phoneTaken) {
      return NextResponse.json({ error: '该手机号已被注册' }, { status: 409 });
    }
    const code = (parsed.data.phoneCode || '').trim();
    if (!code) {
      return NextResponse.json({ error: '请填写短信验证码' }, { status: 400 });
    }
    const valid = await verifyCode({
      target: phone,
      code,
      channel: 'PHONE',
      purpose: 'REGISTER',
    });
    if (!valid) {
      return NextResponse.json({ error: '短信验证码不正确或已过期' }, { status: 400 });
    }
  }

  const exists = await db.user.findFirst({
    where: { OR: [{ username }, { email }] },
    select: { username: true, email: true },
  });
  if (exists) {
    const msg = exists.username === username ? '用户名已被占用' : '邮箱已被注册';
    return NextResponse.json({ error: msg }, { status: 409 });
  }

  const viewerRole = await db.role.findUnique({ where: { name: 'viewer' } });
  if (!viewerRole) {
    return NextResponse.json({ error: '系统未初始化 请联系管理员' }, { status: 500 });
  }

  const user = await db.user.create({
    data: {
      username,
      email,
      displayName,
      phone,
      phoneVerified: phone ? new Date() : null,
      passwordHash: await bcrypt.hash(password, 10),
      status: 'ENABLED',
      roles: { create: [{ roleId: viewerRole.id }] },
    },
    select: { id: true, username: true },
  });

  return NextResponse.json({ ok: true, id: user.id, username: user.username }, { status: 201 });
}
