// app/api/profile/authenticator/setup/route.ts — 生成 Authenticator 绑定密钥与二维码（需登录）
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { buildTotpUri, generateTotpSecret, renderTotpQrDataUrl } from '@/lib/totp';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  if (isRateLimited(`authenticator-setup:${userId}`, 20, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const site = await getSiteSetting();
  if (site.enableAuthenticator !== true) {
    return NextResponse.json({ error: '站点未开启 Authenticator 登录' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const nameInput = typeof body?.name === 'string' ? body.name.trim().slice(0, 30) : '';

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true },
  });
  if (!user) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  // 清理此前未完成验证的临时记录
  await db.authenticatorCredential.deleteMany({
    where: { userId, verifiedAt: null },
  });

  const existingCount = await db.authenticatorCredential.count({
    where: { userId, verifiedAt: { not: null } },
  });
  const name = nameInput || `Authenticator ${existingCount + 1}`;
  const secret = generateTotpSecret();
  const uri = buildTotpUri({
    secret,
    label: nameInput ? `${user.username} (${name})` : user.username,
    issuer: site.title?.trim() || 'RainyNest',
  });
  const qr = await renderTotpQrDataUrl(uri);

  // 每个验证器独立密钥 先保存待确认密钥 验证通过后再写入 verifiedAt
  const created = await db.authenticatorCredential.create({
    data: { userId, name, pendingSecret: secret },
    select: { id: true },
  });
  return NextResponse.json({
    id: created.id,
    name,
    secret,
    uri,
    qr,
  });
}
