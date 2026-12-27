// app/api/posts/related/route.ts — 相关文章推荐（系统内置，公开只读）
// 允许匿名：前台文章页与主题侧栏匿名渲染相关文章；返回内容只有已发布文章的公开字段
// （slug、标题、摘要、发布时间），不含草稿、未审核内容或任何用户私有数据。
import { NextResponse, NextRequest } from 'next/server';
import { getRelatedPosts } from '@/lib/post/related';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get('slug')?.trim();
  if (!slug) return NextResponse.json({ list: [] });

  const raw = Number(req.nextUrl.searchParams.get('limit'));
  const limit = Number.isFinite(raw) && raw > 0 ? Math.min(20, Math.floor(raw)) : 5;

  try {
    const list = await getRelatedPosts(slug, limit);
    return NextResponse.json(
      { list },
      { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } }
    );
  } catch (err) {
    console.error('[api/posts/related] 推荐查询失败:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
