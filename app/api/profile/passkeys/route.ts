// app/api/profile/passkeys/route.ts — 当前登录用户的通行密钥列表与删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { requireStepUp } from '@/lib/step-up';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const deleteSchema = z.object({ id: z.string().min(1).max(64) });

async function getUserId() {
  const session = await auth();
  return session?.user?.id ?? null;
}

// GET：查看当前账号已添加的通行密钥
export async function GET() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const list = await db.passkeyCredential.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      deviceType: true,
      backedUp: true,
      createdAt: true,
      lastUsedAt: true,
    },
  });
  return NextResponse.json({ list });
}

// DELETE：删除当前账号的某个通行密钥
export async function DELETE(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  const stepUp = await requireStepUp(session);
  if (stepUp) return stepUp;
  if (isRateLimited(`passkey-manage:${userId}`, 30, 10 * 60_000)) {
    return NextResponse.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: '参数不正确' }, { status: 400 });
  }

  const result = await db.passkeyCredential.deleteMany({
    where: { id: parsed.data.id, userId },
  });
  if (result.count === 0) {
    return NextResponse.json({ error: '通行密钥不存在' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
