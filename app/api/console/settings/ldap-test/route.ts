// app/api/console/settings/ldap-test/route.ts — 测试 LDAP 连接（需更改设置权限）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission, requireSession } from '@/lib/api-auth';
import { getSiteSetting } from '@/lib/site';
import { testLdapConnection } from '@/lib/ldap';
import { isRateLimited } from '@/lib/comment/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  ldapUrl: z.string().max(300).optional().nullable(),
  ldapBindDn: z.string().max(300).optional().nullable(),
  ldapBindPassword: z.string().max(300).optional().nullable(),
  ldapBaseDn: z.string().max(300).optional().nullable(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;
  const session = await requireSession();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: '未登录' }, { status: 401 });
  if (isRateLimited(`ldap-test:${userId}`, 10, 60_000)) {
    return NextResponse.json({ error: '操作过于频繁 请稍后再试' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }

  const site = await getSiteSetting();
  // 未传字段回退已保存配置；密码留空时沿用已保存的密码（接口已脱敏）
  const url = (parsed.data.ldapUrl ?? site.ldapUrl ?? '').trim();
  const baseDn = (parsed.data.ldapBaseDn ?? site.ldapBaseDn ?? '').trim();
  const bindDn = (parsed.data.ldapBindDn ?? site.ldapBindDn ?? '').trim();
  const typedPassword = parsed.data.ldapBindPassword ?? '';
  const bindPassword = typedPassword.trim()
    ? typedPassword
    : site.ldapBindPassword ?? '';

  if (!url) return NextResponse.json({ error: '请填写 LDAP 地址' }, { status: 400 });
  if (!/^ldaps?:\/\//i.test(url)) {
    return NextResponse.json({ error: 'LDAP 地址需以 ldap:// 或 ldaps:// 开头' }, { status: 400 });
  }
  if (!baseDn) return NextResponse.json({ error: '请填写 Base DN' }, { status: 400 });

  try {
    const result = await testLdapConnection({ url, bindDn, bindPassword, baseDn });
    return NextResponse.json({ ok: true, latencyMs: result.latencyMs });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'LDAP 连接失败' },
      { status: 400 }
    );
  }
}
