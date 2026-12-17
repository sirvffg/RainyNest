// app/api/links/feeds/[id]/route.ts — 单条订阅：已读/收藏/稍后读/隐藏切换与永久删除（需 link:update）
import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { requirePermission } from '@/lib/api-auth';

interface FeedPatch {
  read?: boolean;
  favorite?: boolean;
  readLater?: boolean;
  hidden?: boolean;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const check = await requirePermission('link:update');
  if (check) return check;

  const { id } = await params;
  let body: FeedPatch = {};
  try {
    body = (await req.json()) as FeedPatch;
  } catch {
    return NextResponse.json({ error: '请求格式不正确' }, { status: 400 });
  }

  const data: FeedPatch = {};
  for (const key of ['read', 'favorite', 'readLater', 'hidden'] as const) {
    if (typeof body[key] === 'boolean') data[key] = body[key];
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: '没有需要更新的字段' }, { status: 400 });
  }

  const existing = await db.linkFeedItem.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return NextResponse.json({ error: '条目不存在' }, { status: 404 });

  const item = await db.linkFeedItem.update({ where: { id }, data });
  return NextResponse.json(item);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const check = await requirePermission('link:update');
  if (check) return check;

  const { id } = await params;
  const existing = await db.linkFeedItem.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return NextResponse.json({ error: '条目不存在' }, { status: 404 });

  await db.linkFeedItem.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
