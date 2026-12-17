// app/api/auth/sms-code/route.ts — 发送注册用短信验证码
// 匿名开放的原因：未登录用户注册前需要先接收手机验证码；接口只发一条含 6 位验证码的短信，
// 不返回任何账号或站点数据。限制：短信通道必须开启、同一手机号 60 秒冷却、IP 限流。
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { normalizePhone } from '@/lib/sms';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { sendVerificationCode } from '@/lib/verification';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  phone: z.string().min(6, '请填写手机号').max(20),
});

export async function POST(req: NextRequest) {
  const site = await getSiteSetting();
  if (!site.smsEnabled || site.smsProvider === 'none') {
    return NextResponse.json({ error: '站点暂未开启短信通道' }, { status: 503 });
  }

  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`auth-sms-code:${ip}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '发送过于频繁，请稍后再试' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const phone = normalizePhone(parsed.data.phone);
  if (!phone) {
    return NextResponse.json({ error: '手机号格式不正确' }, { status: 400 });
  }

  const taken = await db.user.findFirst({ where: { phone }, select: { id: true } });
  if (taken) {
    return NextResponse.json({ error: '该手机号已被注册' }, { status: 409 });
  }

  try {
    const result = await sendVerificationCode({
      target: phone,
      channel: 'PHONE',
      purpose: 'REGISTER',
    });
    return NextResponse.json({ ok: true, expiresIn: result.expiresIn });
  } catch (err) {
    const message = err instanceof Error ? err.message : '验证码发送失败';
    const status = message.includes('频繁') ? 429 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
