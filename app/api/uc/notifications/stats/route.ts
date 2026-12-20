// app/api/uc/notifications/stats/route.ts — 未读消息数量（Header 角标）
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ unread: 0 });
  }
  const unread = await db.notification.count({
    where: { userId: session.user.id, readAt: null },
  });
  return NextResponse.json({ unread });
}
