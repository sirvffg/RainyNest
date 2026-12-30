// app/api/guestbook/[id]/route.ts — 删除留言（本人或具备留言删除权限的管理员）
// 服务端校验归属：登录账号、匿名 cookie 哈希，或 guestbook:delete 权限，三者满足其一。
import { NextResponse, NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { isRateLimited } from '@/lib/comment/rate-limit';
import {
  GUESTBOOK_GUEST_COOKIE,
  isGuestbookEnabled,
  readGuestbookGuestHash,
} from '@/lib/guestbook';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const site = await getSiteSetting();
  if (!isGuestbookEnabled(site)) {
    return NextResponse.json({ error: '留言板已关闭' }, { status: 403 });
  }

  const { id } = await params;
  const existing = await db.guestbookEntry.findUnique({
    where: { id },
    select: { id: true, userId: true, guestId: true },
  });
  if (!existing) return NextResponse.json({ error: '留言不存在' }, { status: 404 });

  const session = await auth();
  const guestHash = readGuestbookGuestHash(req.cookies.get(GUESTBOOK_GUEST_COOKIE)?.value);
  const isOwner =
    Boolean(existing.userId && session?.user?.id === existing.userId) ||
    Boolean(!existing.userId && existing.guestId && guestHash && existing.guestId === guestHash);
  const canManage = hasPermission(session, 'guestbook:edit:all');

  if (!isOwner && !canManage) {
    return NextResponse.json({ error: '只能删除自己的留言' }, { status: 403 });
  }
  if (!canManage && guestHash && isRateLimited(`guestbook-delete:${guestHash}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: '操作太频繁 请稍后再试' }, { status: 429 });
  }

  await db.guestbookEntry.delete({ where: { id } });
  revalidatePath('/guestbook');
  return NextResponse.json({ deleted: true });
}
