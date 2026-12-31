// app/rss/route.ts — /rss 别名，输出与 /rss.xml 相同的 RSS 2.0 订阅源
// 允许匿名：RSS 阅读器需要匿名拉取订阅源，只输出已发布文章
import { rssResponse } from '@/lib/feed';

export const runtime = 'nodejs';

export async function GET() {
  return rssResponse();
}
