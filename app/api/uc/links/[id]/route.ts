// app/api/uc/links/[id]/route.ts — 个人中心：维护自己的友链（名称 / 地址 / 图标 / 描述 / 友链页面 / 订阅地址）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { normalizeHttpUrl } from '@/lib/link/url';
import { LINK_SELF_MANAGE } from '@/lib/link/owner-role';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  name: z.string().min(1, '请填写站点名称').max(100).optional(),
  url: z.string().max(300).optional(),
  logo: z.string().max(2048).optional().nullable(),
  description: z.string().max(500).optional().nullable(),
  // 友链页面：申请人站点上放置本站链接的页面，检测反链用
  backlinkScanUrl: z.string().max(2048).optional().nullable(),
  // RSS / Atom 订阅地址
  rssUrl: z.string().max(2048).optional().nullable(),
});

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission(LINK_SELF_MANAGE);
  if (check) return check;
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  const existing = await db.link.findUnique({ where: { id } });
  // 越权与他人的友链一律按不存在处理，避免探测
  if (!existing || existing.ownerUserId !== userId) {
    return NextResponse.json({ error: '友链不存在' }, { status: 404 });
  }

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
  const data = parsed.data;

  const nextUrl = data.url === undefined ? existing.url : normalizeHttpUrl(data.url) ?? '';
  if (!nextUrl) return NextResponse.json({ error: '请输入合法的站点地址（如 example.com）' }, { status: 400 });

  const nextLogo =
    data.logo === undefined ? existing.logo : data.logo ? normalizeHttpUrl(data.logo) : null;
  if (data.logo && !nextLogo) {
    return NextResponse.json({ error: 'Logo 地址格式不正确' }, { status: 400 });
  }

  // 地址变化时同步反链检测页（原本就是站点地址的情况）并重置检测结果
  const urlChanged = nextUrl !== existing.url;
  const fallbackScanUrl =
    urlChanged && existing.backlinkScanUrl === existing.url ? nextUrl : existing.backlinkScanUrl;

  const nextBacklinkScanUrl =
    data.backlinkScanUrl === undefined
      ? fallbackScanUrl
      : data.backlinkScanUrl?.trim()
        ? normalizeHttpUrl(data.backlinkScanUrl)
        : null;
  if (data.backlinkScanUrl?.trim() && !nextBacklinkScanUrl) {
    return NextResponse.json({ error: '友链页面地址格式不正确' }, { status: 400 });
  }
  const backlinkChanged = (nextBacklinkScanUrl ?? null) !== (existing.backlinkScanUrl ?? null);

  const nextRssUrl =
    data.rssUrl === undefined
      ? existing.rssUrl
      : data.rssUrl?.trim()
        ? normalizeHttpUrl(data.rssUrl)
        : null;
  if (data.rssUrl?.trim() && !nextRssUrl) {
    return NextResponse.json({ error: '订阅地址格式不正确' }, { status: 400 });
  }

  const link = await db.link.update({
    where: { id },
    data: {
      name: data.name?.trim() ?? existing.name,
      url: nextUrl,
      logo: nextLogo,
      description: data.description === undefined ? existing.description : data.description?.trim() || null,
      backlinkScanUrl: nextBacklinkScanUrl,
      rssUrl: nextRssUrl,
      ...(urlChanged || backlinkChanged
        ? {
            checkState: urlChanged ? 'UNKNOWN' : existing.checkState,
            checkStatusCode: urlChanged ? null : existing.checkStatusCode,
            checkFinalUrl: urlChanged ? null : existing.checkFinalUrl,
            checkError: urlChanged ? null : existing.checkError,
            checkedAt: urlChanged ? null : existing.checkedAt,
            // 友链页面变了要重新检测反链
            backlinkState: 'NOT_CONFIGURED',
            backlinkMatchedUrl: null,
            backlinkCheckedAt: null,
          }
        : {}),
    },
  });

  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, link: { id: link.id } });
}
