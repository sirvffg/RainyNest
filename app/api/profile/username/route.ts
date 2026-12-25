// app/api/profile/username/route.ts — 用户自助修改用户名（需当前密码确认）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { revalidatePath } from 'next/cache';
import { db } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { renameUser } from '@/lib/username';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  username: z.string().trim().min(3, '用户名至少 3 个字符').max(20, '用户名最长 20 个字符'),
  password: z.string().min(1, '请输入当前密码'),
});

export async function PUT(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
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

  const me = await db.user.findUnique({
    where: { id: session.user.id },
    select: { username: true, passwordHash: true },
  });
  if (!me) return NextResponse.json({ error: '用户不存在' }, { status: 404 });

  // 改名是敏感操作：必须验证当前密码
  if (!me.passwordHash) {
    return NextResponse.json({ error: '该账号没有本地密码 请联系管理员修改用户名' }, { status: 400 });
  }
  const ok = await bcrypt.compare(parsed.data.password, me.passwordHash);
  if (!ok) return NextResponse.json({ error: '当前密码不正确' }, { status: 400 });

  if (me.username === parsed.data.username) {
    return NextResponse.json({ ok: true, username: me.username });
  }

  const result = await renameUser(session.user.id, parsed.data.username);
  if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });

  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true, username: parsed.data.username.trim() });
}
