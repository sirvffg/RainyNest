// app/api/links/verify/route.ts — 手动触发友链检测（可指定 ids 或检测全部）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { checkLink } from '@/lib/link/verify';

const verifySchema = z.object({
  ids: z.array(z.string().min(1)).max(50).optional(),
  all: z.boolean().optional(),
});

/** 单次手动检测上限，避免请求长时间挂起 */
const MAX_MANUAL = 30;

export async function POST(req: NextRequest) {
  const check = await requirePermission('link:verify');
  if (check) return check;

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const { ids, all } = parsed.data;
  if (!ids?.length && !all) {
    return NextResponse.json({ error: '请选择要检测的链接' }, { status: 400 });
  }

  const targets = await db.link.findMany({
    where: all ? { status: 'PUBLISHED' } : { id: { in: ids } },
    orderBy: [{ checkedAt: 'asc' }],
    take: MAX_MANUAL,
    select: { id: true, url: true, backlinkScanUrl: true },
  });

  const site = await getSiteSetting();
  let accessible = 0;
  let inaccessible = 0;

  for (const link of targets) {
    const result = await checkLink(link.url, {
      backlinkScanUrl: link.backlinkScanUrl,
      siteUrl: site.url,
    });
    await db.link.update({
      where: { id: link.id },
      data: {
        checkState: result.checkState,
        checkStatusCode: result.statusCode,
        checkFinalUrl: result.finalUrl,
        checkError: result.error,
        checkedAt: new Date(),
        backlinkState: result.backlinkState,
        backlinkMatchedUrl: result.backlinkMatchedUrl,
        backlinkCheckedAt: link.backlinkScanUrl ? new Date() : null,
      },
    });
    if (result.checkState === 'ACCESSIBLE') accessible += 1;
    else inaccessible += 1;
  }

  return NextResponse.json({
    ok: true,
    checked: targets.length,
    accessible,
    inaccessible,
    truncated: all ? targets.length >= MAX_MANUAL : false,
  });
}
