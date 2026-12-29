// app/atom.xml/route.ts — Atom 1.0 订阅源（系统内置，公开只读）
// 允许匿名：Atom 阅读器需要匿名拉取订阅源，只输出已发布文章
import { buildAtomFeed } from '@/lib/feed';

export const runtime = 'nodejs';

export async function GET() {
  const xml = await buildAtomFeed();
  return new Response(xml, {
    headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
  });
}
