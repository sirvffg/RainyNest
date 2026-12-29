// app/api/links/route.ts — 友链列表 / 创建
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireSession, requirePermission } from '@/lib/api-auth';
import { pluginApiGate } from '@/lib/plugin/api-gate';
import { db } from '@/lib/prisma';
import { normalizeHttpUrl } from '@/lib/link/url';

// 列表：未登录只返回已发布；支持分组（groupId=ungrouped 查未分组）、状态与关键词筛选
export async function GET(req: NextRequest) {
  const session = await requireSession();
  const sp = req.nextUrl.searchParams;
  const groupId = sp.get('groupId');
  const status = sp.get('status');
  const keyword = sp.get('keyword')?.trim();

  const where: Record<string, unknown> = {};
  if (!session) where.status = 'PUBLISHED';
  else if (status && status !== 'ALL') where.status = status;

  if (groupId === 'ungrouped') where.groupId = null;
  else if (groupId) where.groupId = groupId;

  if (keyword) {
    where.OR = [
      { name: { contains: keyword } },
      { url: { contains: keyword } },
      { description: { contains: keyword } },
    ];
  }

  const list = await db.link.findMany({
    where,
    include: {
      group: { select: { id: true, name: true } },
      // 归属账号：后台卡片显示已关联用户名
      owner: { select: { id: true, username: true } },
    },
    orderBy: [{ order: 'asc' }, { createdAt: 'desc' }],
  });
  return NextResponse.json({ list });
}

const createSchema = z.object({
  name: z.string().min(1, '名称不能为空').max(100),
  url: z.string().min(1, 'URL 不能为空'),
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

export async function POST(req: NextRequest) {
  const blocked = await pluginApiGate(req);
  if (blocked) return blocked;
  const check = await requirePermission('link:create');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const url = normalizeHttpUrl(parsed.data.url);
  if (!url) return NextResponse.json({ error: '请输入合法的站点地址（如 example.com）' }, { status: 400 });
  const logo = parsed.data.logo ? normalizeHttpUrl(parsed.data.logo) : null;
  if (parsed.data.logo && !logo) {
    return NextResponse.json({ error: 'Logo 地址格式不正确' }, { status: 400 });
  }
  const backlinkScanUrl = parsed.data.backlinkScanUrl
    ? normalizeHttpUrl(parsed.data.backlinkScanUrl)
    : null;
  const rssUrl = parsed.data.rssUrl ? normalizeHttpUrl(parsed.data.rssUrl) : null;
  if (parsed.data.rssUrl && !rssUrl) {
    return NextResponse.json({ error: '订阅地址格式不正确' }, { status: 400 });
  }

  const groupId = parsed.data.groupId || null;
  if (groupId) {
    const group = await db.linkGroup.findUnique({ where: { id: groupId } });
    if (!group) return NextResponse.json({ error: '分组不存在' }, { status: 400 });
  }

  let order = parsed.data.order;
  if (order === undefined) {
    const max = await db.link.aggregate({ where: { groupId }, _max: { order: true } });
    order = (max._max.order ?? -1) + 1;
  }

  const link = await db.link.create({
    data: {
      name: parsed.data.name.trim(),
      url,
      logo,
      description: parsed.data.description?.trim() || null,
      contact: parsed.data.contact?.trim() || null,
      groupId,
      order,
      status: parsed.data.status ?? 'PUBLISHED',
      featured: parsed.data.featured ?? false,
      backlinkScanUrl,
      rssUrl,
    },
    include: { group: { select: { id: true, name: true } } },
  });
  revalidatePath('/', 'layout');
  return NextResponse.json(link, { status: 201 });
}
