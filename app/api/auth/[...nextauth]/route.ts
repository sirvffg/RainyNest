// app/api/auth/[...nextauth]/route.ts — NextAuth 5 路由处理器
import { NextResponse, type NextRequest } from 'next/server';
import { handlers, auth } from '@/lib/auth';

export const runtime = 'nodejs';

const { GET: nextAuthGet, POST } = handlers;

/** 会话接口走带 Session 校验的 auth() 返回最新用户信息 避免已下线会话仍返回登录态 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ nextauth: string[] }> }) {
  const params = await ctx.params;
  const action = params?.nextauth?.[0];
  if (action === 'session') {
    const session = await auth();
    return NextResponse.json({
      user: session?.user ?? null,
      expires: session?.expires ?? '',
    });
  }
  return (nextAuthGet as (request: NextRequest) => Promise<Response>)(req);
}

export { POST };
