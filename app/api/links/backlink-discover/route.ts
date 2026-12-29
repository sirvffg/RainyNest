// app/api/links/backlink-discover/route.ts — 自动寻找对方友链页（反链检测页）
// 供友链表单的「抓取」按钮使用：按站点地址去对方站点找友链页。
// 优先返回页面里真的链接回本站的友链页；没有时退回第一个路径像友链页的可访问页面。
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { getSiteSetting } from '@/lib/site';
import { normalizeHttpUrl } from '@/lib/link/url';
import { discoverBacklinkPage } from '@/lib/link/backlink';
import { parseDiscoverPaths } from '@/lib/link/discover-paths';
import { resolveBacklinkSiteUrl } from '@/lib/link/verify';
import { UnsafeUrlError } from '@/lib/link/safe-fetch';

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });
  // 只读操作（不写库），但会替服务端发起抓取，仍需创建/编辑友链的权限
  if (!hasPermission(session, 'link:create') && !hasPermission(session, 'link:update')) {
    return NextResponse.json({ error: '没有执行此操作的权限' }, { status: 403 });
  }

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const raw = typeof (body as { url?: unknown })?.url === 'string' ? (body as { url: string }).url : null;
  const url = normalizeHttpUrl(raw);
  if (!url) return NextResponse.json({ error: '请先填写合法的链接地址（如 example.com）' }, { status: 400 });

  const site = await getSiteSetting();
  try {
    // 手动点一次可以多等一会：慢站点单页就要 10 秒以上（首页 + 候选页两跳）
    const found = await discoverBacklinkPage(url, resolveBacklinkSiteUrl(site), {
      deadline: Date.now() + 35_000,
      maxCandidates: 8,
      timeoutMs: 15_000,
      allowUnmatched: true,
      paths: parseDiscoverPaths(site.linkDiscoverPaths),
    });
    if (!found) {
      return NextResponse.json({ found: false, scanUrl: null, matchedUrl: null });
    }
    return NextResponse.json({
      found: true,
      scanUrl: found.scanUrl,
      matchedUrl: found.matchedUrl,
    });
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json({ error: '抓取友链页失败，请手动填写' }, { status: 400 });
  }
}
