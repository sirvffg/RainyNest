// app/api/links/feeds/refresh/route.ts — 手动抓取友链 RSS（需 link:verify 权限）
import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { requirePermission } from '@/lib/api-auth';
import { fetchLinkFeed, runFeedFetchBatch } from '@/lib/link/rss';

export async function POST(req: NextRequest) {
  const check = await requirePermission('link:verify');
  if (check) return check;

  let body: { linkId?: string } = {};
  try {
    body = (await req.json()) as { linkId?: string };
  } catch {
    /* 允许空请求体：不带 linkId 表示按设置批量抓取 */
  }

  if (body.linkId) {
    const link = await db.link.findUnique({
      where: { id: body.linkId },
      select: { id: true, url: true, rssUrl: true, rssEtag: true, rssLastModified: true },
    });
    if (!link) return NextResponse.json({ error: '友链不存在' }, { status: 404 });
    const result = await fetchLinkFeed(link);
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  }

  const result = await runFeedFetchBatch();
  return NextResponse.json(result);
}
