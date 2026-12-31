// app/api/console/sitemap-sources/route.ts — 设置页「Sitemap 内容来源」清单
// 汇总内置来源、插件 sitemapSources 扩展点与自定义链接的启用状态与条目数
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { getSiteSetting } from '@/lib/site';
import { listSitemapSources, parseCustomUrls } from '@/lib/sitemap/sources';

export const runtime = 'nodejs';

export async function GET() {
  const check = await requirePermission('settings:view');
  if (check) return check;

  const site = await getSiteSetting();
  return NextResponse.json({
    sources: await listSitemapSources(),
    customUrls: parseCustomUrls(site.sitemapCustomUrls),
  });
}
