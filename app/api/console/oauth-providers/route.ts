// app/api/console/oauth-providers/route.ts — 自定义 OAuth2 / OIDC 登录提供方列表与创建
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import {
  maskOAuthProvider,
  normalizeOAuthSlug,
  validateOAuthSlug,
} from '@/lib/oauth-providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

const createSchema = z.object({
  slug: z.string().trim().min(2).max(30),
  displayName: z.string().trim().min(1, '请填写显示名称').max(50),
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
  clientId: z.string().trim().min(1, '请填写 Client ID').max(300),
  clientSecret: z.string().min(1, '请填写 Client Secret').max(500),
  authorizationUrl: httpUrl('授权地址'),
  tokenUrl: httpUrl('Token 地址'),
  userInfoUrl: httpUrl('用户信息地址'),
  scopes: z.string().trim().max(500).optional().nullable(),
  scopeSeparator: z.string().max(4).optional().nullable(),
  userInfoMethod: z.enum(['header', 'query', 'form']).optional(),
  userIdAttribute: attrName('用户唯一标识属性').min(1, '请填写用户唯一标识属性'),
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

// GET（需要查看设置权限 settings:view）：列表 密钥脱敏
export async function GET() {
  const check = await requirePermission('settings:view');
  if (check) return check;
  const providers = await db.oAuthProvider.findMany({
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return NextResponse.json({ providers: providers.map(maskOAuthProvider) });
}

// POST（需要更改设置权限 settings:update）：创建自定义 OAuth2 / OIDC 提供方
export async function POST(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  const body = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const data = parsed.data;
  const slug = normalizeOAuthSlug(data.slug);
  const slugError = validateOAuthSlug(slug);
  if (slugError) return NextResponse.json({ error: slugError }, { status: 400 });

  const exists = await db.oAuthProvider.findUnique({ where: { slug }, select: { id: true } });
  if (exists) {
    return NextResponse.json({ error: '该标识已被使用 请更换' }, { status: 409 });
  }

  try {
    const created = await db.oAuthProvider.create({
      data: {
        slug,
        displayName: data.displayName.trim(),
        description: optionalText(data.description),
        logoUrl: optionalText(data.logoUrl),
        enabled: data.enabled !== false,
        clientId: data.clientId.trim(),
        clientSecret: data.clientSecret.trim(),
        authorizationUrl: data.authorizationUrl.trim(),
        tokenUrl: data.tokenUrl.trim(),
        userInfoUrl: data.userInfoUrl.trim(),
        scopes: optionalText(data.scopes) || 'openid profile email',
        scopeSeparator: data.scopeSeparator?.trim() || ' ',
        userInfoMethod: data.userInfoMethod || 'header',
        userIdAttribute: data.userIdAttribute.trim(),
        emailAttribute: optionalText(data.emailAttribute) || 'email',
        nameAttribute: optionalText(data.nameAttribute) || 'name',
        avatarAttribute: optionalText(data.avatarAttribute) || 'picture',
        proxyUrl: optionalText(data.proxyUrl),
        ignoreSsl: data.ignoreSsl === true,
        extraAuthParams: optionalText(data.extraAuthParams),
        helpUrl: optionalText(data.helpUrl),
        sortOrder: data.sortOrder ?? 0,
      },
    });
    return NextResponse.json({ provider: maskOAuthProvider(created) });
  } catch {
    return NextResponse.json({ error: '创建失败 请稍后重试' }, { status: 500 });
  }
}
