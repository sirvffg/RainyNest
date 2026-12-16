// app/api/comments/avatar/qq/route.ts — QQ 邮箱头像代理
// 公开 GET：只读图片，评论列表对匿名访客也要显示头像，因此允许匿名访问。
// 入参是加密 token，服务端解密出 QQ 号再去 fetch，前端永远拿不到 QQ 号。
import { NextResponse, NextRequest } from 'next/server';
import { decodeQqToken } from '@/lib/comment/qq-avatar';

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('t') || '';
  const qq = decodeQqToken(token);
  if (!qq) {
    return NextResponse.json({ error: '头像参数不合法' }, { status: 400 });
  }

  try {
    const upstream = await fetch(`https://q1.qlogo.cn/g?b=sdk&s=100&nk=${qq}`, {
      // 服务端缓存一天，减少对 QQ 头像服务的请求
      next: { revalidate: 86400 },
    });
    if (!upstream.ok) {
      return NextResponse.json({ error: '头像获取失败' }, { status: 502 });
    }
    const body = await upstream.arrayBuffer();
    return new NextResponse(body, {
      headers: {
        'Content-Type': upstream.headers.get('content-type') || 'image/jpeg',
        // 同一 QQ 号 token 固定，可长期缓存
        'Cache-Control': 'public, max-age=86400, immutable',
      },
    });
  } catch {
    return NextResponse.json({ error: '头像获取失败' }, { status: 502 });
  }
}
