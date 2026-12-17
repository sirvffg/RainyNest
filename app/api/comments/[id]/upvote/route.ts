// app/api/comments/[id]/upvote/route.ts — 评论点赞
// 匿名可访问：点赞是低风险只读反馈，服务端按 IP 限流，前端用 localStorage 去重
import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { publishCommentEvent } from '@/lib/comment/events';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Ctx) {
  const site = await getSiteSetting();
  const ip = resolveClientIp(req.headers, site) || 'unknown';
  if (isRateLimited(`comment-upvote:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: '操作过于频繁' }, { status: 429 });
  }

  const { id } = await params;
  const existing = await db.comment.findUnique({
    where: { id },
    select: { id: true, status: true, postId: true, pageId: true, targetKey: true },
  });
  if (!existing || existing.status !== 'APPROVED') {
    return NextResponse.json({ error: '评论不存在' }, { status: 404 });
  }

  // action=down 取消点赞；其余情况视为点赞
  let action = 'up';
  try {
    const body = (await req.json()) as { action?: string } | null;
    if (body?.action === 'down') action = 'down';
  } catch { /* 无 JSON 请求体时默认点赞 */ }

  if (action === 'down') {
    await db.comment.updateMany({
      where: { id, upvotes: { gt: 0 } },
      data: { upvotes: { decrement: 1 } },
    });
  } else {
    await db.comment.update({ where: { id }, data: { upvotes: { increment: 1 } } });
  }

  const updated = await db.comment.findUnique({ where: { id }, select: { upvotes: true } });
  const upvotes = updated?.upvotes ?? 0;
  publishCommentEvent(
    { postId: existing.postId, pageId: existing.pageId, targetKey: existing.targetKey },
    { type: 'upvote', commentId: id, upvotes }
  );
  return NextResponse.json({ upvotes });
}
