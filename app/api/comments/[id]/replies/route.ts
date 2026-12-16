// app/api/comments/[id]/replies/route.ts — 评论回复分页（公开，含私密回复可见性过滤）
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { getCommentConfig } from '@/lib/comment/config';
import { loadReplyPage } from '@/lib/comment/query';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const session = await auth();
  const viewer = {
    id: session?.user?.id,
    canManage: hasPermission(session, 'comment:approve') || hasPermission(session, 'comment:delete'),
  };
  const { id } = await params;
  const page = Math.max(1, parseInt(req.nextUrl.searchParams.get('page') || '1', 10) || 1);
  const config = await getCommentConfig();
  const result = await loadReplyPage(id, config, viewer, page);
  if (!result) return NextResponse.json({ error: '评论不存在' }, { status: 404 });
  return NextResponse.json(result);
}
