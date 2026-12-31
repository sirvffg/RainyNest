// app/atom/route.ts — /atom 别名，输出与 /atom.xml 相同的 Atom 1.0 订阅源
// 允许匿名：Atom 阅读器需要匿名拉取订阅源，只输出已发布文章
import { atomResponse } from '@/lib/feed';

export const runtime = 'nodejs';

export async function GET() {
  return atomResponse();
}
