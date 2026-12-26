// app/api/console/users/audit/route.ts — 用户操作审计列表
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 动作 → 中文名（前端筛选与标签共用） */
const ACTION_LABELS: Record<string, string> = {
  create: '新建用户',
  update: '编辑资料',
  delete: '删除用户',
  enable: '启用账号',
  disable: '禁用账号',
  'reset-password': '重置密码',
  'assign-role': '调整角色',
  'site-owner': '站长变更',
  'revoke-session': '下线设备',
  batch: '批量操作',
};

export async function GET(req: NextRequest) {
  const check = await requirePermission('user:list');
  if (check) return check;

  const params = req.nextUrl.searchParams;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(params.get('pageSize')) || 20));
  const action = (params.get('action') || '').trim();
  const keyword = (params.get('keyword') || '').trim();
  const order = params.get('order') === 'asc' ? 'asc' : 'desc';

  const where = {
    ...(action ? { action } : {}),
    ...(keyword
      ? {
          OR: [
            { actorName: { contains: keyword } },
            { targetName: { contains: keyword } },
            { detail: { contains: keyword } },
          ],
        }
      : {}),
  };

  const [total, list] = await Promise.all([
    db.userAuditLog.count({ where }),
    db.userAuditLog.findMany({
      where,
      orderBy: { createdAt: order },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return NextResponse.json({ list, total, page, pageSize, actions: ACTION_LABELS });
}
