// app/api/auth/[...nextauth]/route.ts — NextAuth 5 路由处理器
import { NextResponse, type NextRequest } from 'next/server';
import { handlers, auth } from '@/lib/auth';

export const runtime = 'nodejs';

const { GET: nextAuthGet, POST: nextAuthPost } = handlers;

/** 第三方 OAuth 直连回调通过该短时 Cookie 传递「不记住账户」标记 */
const NO_REMEMBER_COOKIE = 'rn_no_remember';

/** 去掉 Set-Cookie 中会话 Cookie 的持久化属性（未勾选记住账户 → 关闭浏览器即失效） */
function stripSessionPersistence(res: Response, clearNoRemember = false): Response {
  const cookieHeaders =
    typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  if (cookieHeaders.length === 0 && !clearNoRemember) return res;
  const headers = new Headers(res.headers);
  headers.delete('set-cookie');
  for (const raw of cookieHeaders) {
    const isSessionCookie = /^(?:__Secure-)?authjs\.session-token=/i.test(raw.trim());
    if (!isSessionCookie) {
      headers.append('set-cookie', raw);
      continue;
    }
    const parts = raw
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);
    const kept = [parts[0]];
    for (let i = 1; i < parts.length; i++) {
      // 去掉 Max-Age / Expires 后浏览器会把它当作会话 Cookie
      if (/^(max-age|expires)=/i.test(parts[i])) continue;
      kept.push(parts[i]);
    }
    headers.append('set-cookie', kept.join('; '));
  }
  if (clearNoRemember) {
    headers.append(
      'set-cookie',
      `${NO_REMEMBER_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${
        process.env.NODE_ENV === 'production' ? '; Secure' : ''
      }`
    );
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

/** 判断本次登录请求是否未勾选「记住账户」（credentials / social-bridge 回调表单都带 remember 字段） */
async function isRememberOff(req: NextRequest): Promise<boolean> {
  const contentType = req.headers.get('content-type') || '';
  try {
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const text = await req.clone().text();
      const value = new URLSearchParams(text).get('remember');
      return value === '0' || value === 'false';
    }
    if (contentType.includes('application/json')) {
      const data = (await req.clone().json()) as { remember?: unknown };
      return data?.remember === false || data?.remember === '0' || data?.remember === 'false';
    }
  } catch {
    /* 解析失败按默认记住处理 */
  }
  return false;
}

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
  const noRemember = req.cookies.get(NO_REMEMBER_COOKIE)?.value === '1';
  const res = await (nextAuthGet as unknown as (request: NextRequest) => Promise<Response>)(req);
  // 第三方 OAuth 直连回调：若浏览器带有不记住标记 登录成功后清除 Cookie 持久化并删除标记
  if (action === 'callback' && noRemember) {
    return stripSessionPersistence(res, true);
  }
  return res;
}

export async function POST(req: NextRequest) {
  const rememberOff = await isRememberOff(req);
  const res = await (nextAuthPost as unknown as (request: NextRequest) => Promise<Response>)(req);
  if (rememberOff) return stripSessionPersistence(res);
  return res;
}
