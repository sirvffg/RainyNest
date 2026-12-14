// app/api/pages/[id]/references/route.ts — 页面被哪些菜单项引用（删除前提示用）
import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { requirePermission } from '@/lib/api-auth';
import { findPageMenuRefs } from '@/lib/menu-refs';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const check = await requirePermission('page:delete');
  if (check) return check;

  const { id } = await params;
  const page = await db.page.findUnique({ where: { id }, select: { slug: true } });
  if (!page) return NextResponse.json({ error: '页面不存在' }, { status: 404 });

  const menus = await findPageMenuRefs(page.slug);
  return NextResponse.json({ menus });
}
