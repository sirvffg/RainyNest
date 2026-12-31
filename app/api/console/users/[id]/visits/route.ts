// app/api/console/users/[id]/visits/route.ts — 用户详情「访问记录」分页
// 数据来自访问库 PageView（只读，按 createdAt 倒序），分页返回全量历史
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { analytics } from '@/lib/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('user:list');
  if (check) return check;

  const { id } = await params;
  const url = new URL(req.url);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const size = Math.min(100, Math.max(1, Number(url.searchParams.get('size')) || 20));

  const where = { userId: id };
  const [total, rows] = await Promise.all([
    analytics.pageView.count({ where }).catch(() => 0),
    analytics.pageView
      .findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
        select: {
          id: true,
          path: true,
          ip: true,
          location: true,
          userAgent: true,
          referer: true,
          status: true,
          createdAt: true,
        },
      })
      .catch(() => []),
  ]);

  return NextResponse.json({
    total,
    page,
    size,
    items: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
  });
}
