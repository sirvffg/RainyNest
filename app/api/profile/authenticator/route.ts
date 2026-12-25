// app/api/profile/authenticator/route.ts — 当前账号的 Authenticator 验证器列表与删除
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function getUserId() {
  const session = await auth();
  return session?.user?.id ?? null;
}

// GET：查询已绑定的验证器列表
export async function GET() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const list = await db.authenticatorCredential.findMany({
    where: { userId, verifiedAt: { not: null } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, createdAt: true, lastUsedAt: true },
  });
  return NextResponse.json({
    enabled: list.length > 0,
    enabledAt: list[0]?.createdAt ?? null,
    list,
  });
}

// DELETE：删除指定验证器；未传 id 时清空当前账号全部验证器
export async function DELETE(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  if (isRateLimited(`authenticator-manage:${userId}`, 20, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const id = req.nextUrl.searchParams.get('id')?.trim();
  if (id) {
    const existing = await db.authenticatorCredential.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) return NextResponse.json({ error: '未找到对应的 Authenticator 验证器' }, { status: 404 });
    await db.authenticatorCredential.delete({ where: { id: existing.id } });
    return NextResponse.json({ ok: true, id: existing.id });
  }

  await db.authenticatorCredential.deleteMany({ where: { userId } });
  return NextResponse.json({ ok: true });
}
