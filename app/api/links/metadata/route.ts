// app/api/links/metadata/route.ts — 抓取站点标题/描述/图标（新建或编辑友链时自动填充）
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { normalizeHttpUrl } from '@/lib/link/url';
import { fetchSiteMetadata } from '@/lib/link/metadata';
import { UnsafeUrlError } from '@/lib/link/safe-fetch';

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });
  if (!hasPermission(session, 'link:create') && !hasPermission(session, 'link:update')) {
    return NextResponse.json({ error: '没有执行此操作的权限' }, { status: 403 });
  }

  const url = normalizeHttpUrl(req.nextUrl.searchParams.get('url'));
  if (!url) return NextResponse.json({ error: '请输入合法的站点地址（如 example.com）' }, { status: 400 });

  try {
    const metadata = await fetchSiteMetadata(url);
    return NextResponse.json(metadata);
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const name = (err as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      return NextResponse.json({ error: '站点响应超时，请稍后重试或手动填写' }, { status: 408 });
    }
    return NextResponse.json({ error: '抓取站点信息失败，请手动填写' }, { status: 400 });
  }
}
