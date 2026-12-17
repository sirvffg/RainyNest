// app/api/links/feeds/read-all/route.ts — 全部标为已读（可指定订阅源，需 link:update）
import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { requirePermission } from '@/lib/api-auth';

export async function POST(req: NextRequest) {
  const check = await requirePermission('link:update');
  if (check) return check;

  let body: { linkId?: string } = {};
  try {
    body = (await req.json()) as { linkId?: string };
  } catch {
    /* 允许空请求体：不带 linkId 表示全部订阅源 */
  }

  const result = await db.linkFeedItem.updateMany({
    where: { read: false, ...(body.linkId ? { linkId: body.linkId } : {}) },
    data: { read: true },
  });
  return NextResponse.json({ updated: result.count });
}
