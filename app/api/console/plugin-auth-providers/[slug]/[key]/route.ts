// app/api/console/plugin-auth-providers/[slug]/[key]/route.ts — 后台配置插件登录方式
// 需要 settings:update 权限；密钥字段留空保存表示保留旧值；启用前校验必填字段完整性。
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { bootPlugins } from '@/lib/plugin/engine';
import {
  getEffectivePluginAuthProvider,
  maskPluginAuthProviderConfig,
  savePluginAuthProviderConfig,
  updatePluginAuthProviderState,
} from '@/lib/plugin/auth-providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string; key: string }> };

const bodySchema = z.object({
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(9999).optional(),
  requireTwoFactor: z.boolean().optional(),
  config: z
    .record(z.string(), z.union([z.string().max(2000), z.boolean(), z.null()]))
    .optional(),
});

async function updateProvider(req: NextRequest, { params }: Params) {
  const check = await requirePermission('settings:update');
  if (check) return check;
  const { slug, key } = await params;

  await bootPlugins();
  const provider = await getEffectivePluginAuthProvider(slug, key);
  if (!provider) return NextResponse.json({ error: '登录方式不存在或插件未启用' }, { status: 404 });

  const body = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: '提交的数据格式不正确' }, { status: 400 });
  }
  const data = parsed.data;

  let nextConfig = provider.config;
  if (data.config) {
    const savedConfig = await savePluginAuthProviderConfig(provider, data.config);
    if (savedConfig.error || !savedConfig.config) {
      return NextResponse.json({ error: savedConfig.error || '保存配置失败' }, { status: 400 });
    }
    nextConfig = savedConfig.config;
  }

  const result = await updatePluginAuthProviderState(provider, {
    config: nextConfig,
    enabled: data.enabled,
    priority: data.priority,
    requireTwoFactor: data.requireTwoFactor,
  });
  if (result.error || !result.provider) {
    return NextResponse.json({ error: result.error || '保存失败' }, { status: 400 });
  }

  const masked = maskPluginAuthProviderConfig(result.provider);
  return NextResponse.json({
    ok: true,
    provider: {
      id: result.provider.id,
      pluginSlug: result.provider.pluginSlug,
      key: result.provider.key,
      title: result.provider.def.title,
      enabled: result.provider.enabled,
      priority: result.provider.priority,
      requireTwoFactor: result.provider.requireTwoFactor,
      ready: result.provider.ready,
      values: masked.values,
      hasSecret: masked.hasSecret,
    },
  });
}

export async function PUT(req: NextRequest, context: Params) {
  return updateProvider(req, context);
}

export async function PATCH(req: NextRequest, context: Params) {
  return updateProvider(req, context);
}
