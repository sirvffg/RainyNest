// app/api/uc/links/route.ts — 个人中心：我的友链列表（只返回归属当前用户的友链）
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { LINK_SELF_MANAGE } from '@/lib/link/owner-role';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const check = await requirePermission(LINK_SELF_MANAGE);
  if (check) return check;
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const links = await db.link.findMany({
    where: { ownerUserId: userId },
    orderBy: [{ featured: 'desc' }, { order: 'asc' }],
    select: {
      id: true,
      name: true,
      url: true,
      logo: true,
      description: true,
      status: true,
      featured: true,
      backlinkState: true,
      checkState: true,
    },
  });
  return NextResponse.json({ links });
}
