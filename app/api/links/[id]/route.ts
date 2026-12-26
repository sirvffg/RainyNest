// app/api/links/[id]/route.ts — 友链更新 / 删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { db } from '@/lib/prisma';
import { requirePermission } from '@/lib/api-auth';
import { normalizeHttpUrl } from '@/lib/link/url';

type Ctx = { params: Promise<{ id: string }> };

const putSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  url: z.string().min(1).optional(),
  logo: z.string().optional().nullable(),
  description: z.string().max(500).optional().nullable(),
  contact: z.string().max(200).optional().nullable(),
  groupId: z.string().optional().nullable(),
  order: z.number().int().optional(),
  status: z.enum(['PUBLISHED', 'HIDDEN']).optional(),
  featured: z.boolean().optional(),
  backlinkScanUrl: z.string().optional().nullable(),
  rssUrl: z.string().optional().nullable(),
});

export async function PUT(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('link:update');
  if (check) return check;

  const { id } = await params;
  const existing = await db.link.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '友链不存在' }, { status: 404 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  const data = parsed.data;

  const nextUrl = data.url !== undefined ? normalizeHttpUrl(data.url) : existing.url;
  if (!nextUrl) return NextResponse.json({ error: '请输入合法的 http(s) 链接地址' }, { status: 400 });

  const nextLogo =
    data.logo === undefined ? existing.logo : data.logo ? normalizeHttpUrl(data.logo) : null;
  if (data.logo && !nextLogo) {
    return NextResponse.json({ error: 'Logo 地址格式不正确' }, { status: 400 });
  }

  const nextBacklink =
    data.backlinkScanUrl === undefined
      ? existing.backlinkScanUrl
      : data.backlinkScanUrl
        ? normalizeHttpUrl(data.backlinkScanUrl)
        : null;

  const nextRss =
    data.rssUrl === undefined
      ? existing.rssUrl
      : data.rssUrl
        ? normalizeHttpUrl(data.rssUrl)
        : null;
  if (data.rssUrl && !nextRss) {
    return NextResponse.json({ error: '订阅地址格式不正确' }, { status: 400 });
  }

  const groupId = data.groupId === undefined ? existing.groupId : data.groupId || null;
  if (groupId) {
    const group = await db.linkGroup.findUnique({ where: { id: groupId } });
    if (!group) return NextResponse.json({ error: '分组不存在' }, { status: 400 });
  }

  // 地址或反链扫描页变化时清空检测结果，等待下一轮检测
  const checkChanged =
    nextUrl !== existing.url || nextBacklink !== existing.backlinkScanUrl;

  const link = await db.link.update({
    where: { id },
    data: {
      name: data.name?.trim() ?? existing.name,
      url: nextUrl,
      logo: nextLogo,
      description: data.description === undefined ? existing.description : data.description?.trim() || null,
      contact: data.contact === undefined ? existing.contact : data.contact?.trim() || null,
      groupId,
      order: data.order ?? existing.order,
      status: data.status ?? existing.status,
      featured: data.featured ?? existing.featured,
      backlinkScanUrl: nextBacklink,
      rssUrl: nextRss,
      ...(nextRss !== existing.rssUrl
        ? { rssState: 'IDLE', rssError: null, rssCheckedAt: null, rssEtag: null, rssLastModified: null, rssFailureCount: 0 }
        : {}),
      ...(checkChanged
        ? {
            checkState: 'UNKNOWN',
            checkStatusCode: null,
            checkFinalUrl: null,
            checkError: null,
            checkedAt: null,
            backlinkState: nextBacklink ? 'MISSING' : 'NOT_CONFIGURED',
            backlinkMatchedUrl: null,
            backlinkCheckedAt: null,
          }
        : {}),
    },
    include: { group: { select: { id: true, name: true } } },
  });
  revalidatePath('/', 'layout');
  return NextResponse.json(link);
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('link:delete');
  if (check) return check;

  const { id } = await params;
  const existing = await db.link.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '友链不存在' }, { status: 404 });

  await db.link.delete({ where: { id } });
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true });
}
