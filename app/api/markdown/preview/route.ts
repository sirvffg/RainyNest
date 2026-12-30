// app/api/markdown/preview/route.ts — 后台编辑器的 Markdown 预览（需登录）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession } from '@/lib/api-auth';
import { renderMarkdown } from '@/lib/markdown/processor';

const schema = z.object({ content: z.string().max(20000) });

// 只读渲染，无写操作；仍要求登录，避免匿名刷渲染算力
export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  return NextResponse.json({ html: await renderMarkdown(parsed.data.content) });
}
