// app/api/install/route.ts — 执行安装（匿名可访问，但只允许在未安装时成功一次）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { getInstallState } from '@/lib/install/state';
import { runInstall, InstallError } from '@/lib/install/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 同 IP 每分钟最多 5 次：安装要跑 bcrypt，不限流会被拿来消耗 CPU
const WINDOW_MS = 60_000;
const MAX_HITS = 5;
const hits = new Map<string, number[]>();

function clientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((at) => now - at < WINDOW_MS);
  if (list.length >= MAX_HITS) {
    hits.set(ip, list);
    return true;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

const bodySchema = z.object({
  site: z.object({
    title: z.string().trim().min(1, '请填写站点名称').max(100, '站点名称最多 100 字'),
    url: z.string().trim().url('站点地址需要是完整地址，例如 https://example.com').max(500),
    description: z.string().trim().max(500, '站点描述最多 500 字').optional().nullable(),
    // true（默认）：不写 NEXTAUTH_URL，按请求 Host 自动判断；false：把站点地址固定进去
    autoOrigin: z.boolean().optional(),
  }),
  admin: z.object({
    username: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{3,32}$/, '用户名 3-32 位，仅限字母、数字、下划线与短横线'),
    email: z.string().trim().email('邮箱格式不正确').max(200),
    displayName: z.string().trim().max(50).optional().nullable(),
    password: z
      .string()
      .min(8, '密码至少 8 位')
      .max(100, '密码最多 100 位')
      .refine((value) => /[a-zA-Z]/.test(value) && /[0-9]/.test(value), '密码需要同时包含字母和数字'),
  }),
  withDemo: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const state = await getInstallState(true);
  if (state.installed) {
    return NextResponse.json({ error: '站点已完成安装，不能重复执行' }, { status: 403 });
  }

  const ip = clientIp(req);
  if (rateLimited(ip)) {
    return NextResponse.json({ error: '请求过于频繁，请稍后再试' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  try {
    await runInstall({
      site: {
        title: parsed.data.site.title,
        url: parsed.data.site.url.replace(/\/+$/, ''),
        description: parsed.data.site.description ?? null,
        autoOrigin: parsed.data.site.autoOrigin !== false,
      },
      admin: {
        username: parsed.data.admin.username,
        email: parsed.data.admin.email,
        displayName: parsed.data.admin.displayName ?? null,
        password: parsed.data.admin.password,
      },
      // 默认导入示例内容，安装页可以取消勾选
      withDemo: parsed.data.withDemo !== false,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof InstallError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[api/install] failed:', err);
    return NextResponse.json({ error: '安装失败，请查看服务端日志' }, { status: 500 });
  }
}
