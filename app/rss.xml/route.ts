// app/rss.xml/route.ts — RSS 2.0 订阅源（系统内置，公开只读）
// 允许匿名：RSS 阅读器需要匿名拉取订阅源，只输出已发布文章
import { rssResponse } from '@/lib/feed';

export const runtime = 'nodejs';

export async function GET() {
  return rssResponse();
}
