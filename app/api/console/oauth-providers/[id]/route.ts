// app/api/console/oauth-providers/[id]/route.ts — 自定义 OAuth2 / OIDC 提供方更新与删除
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { buildOAuthIdentityProvider, maskOAuthProvider } from '@/lib/oauth-providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

const httpUrl = (label: string) =>
  z
    .string()
    .trim()
    .max(500)
    .refine((value) => /^https?:\/\//i.test(value), `${label}需以 http:// 或 https:// 开头`);

const attrName = (label: string) =>
  z
    .string()
    .trim()
    .max(64)
    .regex(/^[A-Za-z0-9_.-]*$/, `${label}只能包含字母 数字 下划线 点与横线`);

const updateSchema = z.object({
  displayName: z.string().trim().min(1, '请填写显示名称').max(50).optional(),
  description: z.string().trim().max(200).optional().nullable(),
  logoUrl: z
    .string()
    .trim()
    .max(500)
    .refine(
      (value) => !value || /^https?:\/\//i.test(value) || value.startsWith('/'),
      '图标地址需为 http(s) 地址或站内路径'
    )
    .optional()
    .nullable(),
  enabled: z.boolean().optional(),
  clientId: z.string().trim().min(1, '请填写 Client ID').max(300).optional(),
  clientSecret: z.string().max(500).optional().nullable(),
  authorizationUrl: httpUrl('授权地址').optional(),
  tokenUrl: httpUrl('Token 地址').optional(),
  userInfoUrl: httpUrl('用户信息地址').optional(),
  scopes: z.string().trim().max(500).optional().nullable(),
  scopeSeparator: z.string().max(4).optional().nullable(),
  userInfoMethod: z.enum(['header', 'query', 'form']).optional(),
  userIdAttribute: attrName('用户唯一标识属性').min(1, '请填写用户唯一标识属性').optional(),
  emailAttribute: attrName('邮箱属性').optional().nullable(),
  nameAttribute: attrName('显示名属性').optional().nullable(),
  avatarAttribute: attrName('头像属性').optional().nullable(),
  proxyUrl: z
    .string()
    .trim()
    .max(500)
    .refine(
      (value) => !value || /^https?:\/\//i.test(value),
      '代理地址需以 http:// 或 https:// 开头'
    )
    .optional()
    .nullable(),
  ignoreSsl: z.boolean().optional(),
  extraAuthParams: z.string().trim().max(500).optional().nullable(),
  helpUrl: z
    .string()
    .trim()
    .max(500)
    .refine(
      (value) => !value || /^https?:\/\//i.test(value),
      '帮助页地址需以 http:// 或 https:// 开头'
    )
    .optional()
    .nullable(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});

function optionalText(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed ? trimmed : null;
}

// PUT / PATCH（需要更改设置权限 settings:update）：更新配置 密钥留空保留原值
async function updateProvider(req: NextRequest, { params }: Params) {
  const check = await requirePermission('settings:update');
  if (check) return check;
  const { id } = await params;

  const existing = await db.oAuthProvider.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '提供方不存在' }, { status: 404 });

  const body = await req.json().catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const data = parsed.data;
  const update: Record<string, unknown> = {};
  if (data.displayName !== undefined) update.displayName = data.displayName.trim();
  if (data.description !== undefined) update.description = optionalText(data.description);
  if (data.logoUrl !== undefined) update.logoUrl = optionalText(data.logoUrl);
  if (data.enabled !== undefined) update.enabled = data.enabled;
  if (data.clientId !== undefined) update.clientId = data.clientId.trim();
  // 密钥：空串 / null 视为未修改
  if (typeof data.clientSecret === 'string' && data.clientSecret.trim()) {
    update.clientSecret = data.clientSecret.trim();
  }
  if (data.authorizationUrl !== undefined) update.authorizationUrl = data.authorizationUrl.trim();
  if (data.tokenUrl !== undefined) update.tokenUrl = data.tokenUrl.trim();
  if (data.userInfoUrl !== undefined) update.userInfoUrl = data.userInfoUrl.trim();
  if (data.scopes !== undefined) update.scopes = optionalText(data.scopes) || 'openid profile email';
  if (data.scopeSeparator !== undefined) update.scopeSeparator = data.scopeSeparator?.trim() || ' ';
  if (data.userInfoMethod !== undefined) update.userInfoMethod = data.userInfoMethod;
  if (data.userIdAttribute !== undefined) update.userIdAttribute = data.userIdAttribute.trim();
  if (data.emailAttribute !== undefined) {
    update.emailAttribute = optionalText(data.emailAttribute) || 'email';
  }
  if (data.nameAttribute !== undefined) {
    update.nameAttribute = optionalText(data.nameAttribute) || 'name';
  }
  if (data.avatarAttribute !== undefined) {
    update.avatarAttribute = optionalText(data.avatarAttribute) || 'picture';
  }
  if (data.proxyUrl !== undefined) update.proxyUrl = optionalText(data.proxyUrl);
  if (data.ignoreSsl !== undefined) update.ignoreSsl = data.ignoreSsl;
  if (data.extraAuthParams !== undefined) update.extraAuthParams = optionalText(data.extraAuthParams);
  if (data.helpUrl !== undefined) update.helpUrl = optionalText(data.helpUrl);
  if (data.sortOrder !== undefined) update.sortOrder = data.sortOrder;

  try {
    const updated = await db.oAuthProvider.update({ where: { id }, data: update });
    return NextResponse.json({ provider: maskOAuthProvider(updated) });
  } catch {
    return NextResponse.json({ error: '保存失败 请稍后重试' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, ctx: Params) {
  return updateProvider(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: Params) {
  return updateProvider(req, ctx);
}

// DELETE（需要更改设置权限 settings:update）：删除提供方并清理对应的第三方绑定
export async function DELETE(_req: NextRequest, { params }: Params) {
  const check = await requirePermission('settings:update');
  if (check) return check;
  const { id } = await params;

  const existing = await db.oAuthProvider.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: '提供方不存在' }, { status: 404 });

  await db.$transaction([
    db.identity.deleteMany({
      where: { provider: buildOAuthIdentityProvider(existing.slug) },
    }),
    db.oAuthProvider.delete({ where: { id } }),
  ]);
  return NextResponse.json({ ok: true });
}
