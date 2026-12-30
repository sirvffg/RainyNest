// app/api/pages/[id]/references/route.ts — 页面被哪些菜单项引用（删除前提示用）
import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { requireSession } from '@/lib/api-auth';
import { editScope } from '@/lib/permission/scope';
import { findPageMenuRefs } from '@/lib/menu-refs';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  // 只有能编辑页面（删除前确认）的账号才需要看引用清单
  const session = await requireSession();
  if (!session?.user) return NextResponse.json({ error: '未登录' }, { status: 401 });
  if (editScope(session, 'page') === 'none') {
    return NextResponse.json({ error: '没有执行此操作的权限' }, { status: 403 });
  }

  const { id } = await params;
  const page = await db.page.findUnique({ where: { id }, select: { slug: true } });
  if (!page) return NextResponse.json({ error: '页面不存在' }, { status: 404 });

  const menus = await findPageMenuRefs(page.slug);
  return NextResponse.json({ menus });
}
