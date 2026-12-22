// app/api/console/plugins/[slug]/config/route.ts — 插件配置保存（数据根 plugins-json/<slug>.config.json）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession, hasPermission } from '@/lib/api-auth';
import { getConfigFieldPermissions, getDeclaredPermissionNames, readPluginManifest } from '@/lib/plugin/manifest';
import { resetPluginCache } from '@/lib/plugin/engine';
import { revalidateSitePages } from '@/lib/ext-installer';
import { getPluginConfigStore } from '@/lib/plugin/json-store';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ slug: string }> };

const putSchema = z.object({
  config: z.record(z.unknown()),
});

export async function PUT(req: NextRequest, { params }: Ctx) {
  const { slug } = await params;

  // 宿主权限：允许修改插件配置
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  if (!hasPermission(session, 'plugin:config')) {
    return NextResponse.json({ error: '没有执行此操作的权限' }, { status: 403 });
  }
  // 插件权限：清单声明了 permissions 时，还必须拥有其中任一（超管 * 放行；未声明视为不限制）
  const declared = getDeclaredPermissionNames(readPluginManifest(slug));
  if (declared.length > 0 && !declared.some((name) => hasPermission(session, name))) {
    return NextResponse.json({ error: '没有配置该插件的权限' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'config 必须是对象' }, { status: 400 });
  }

  // 字段级权限：清单给配置字段声明了 permission 时，无权限的字段不允许改写
  let config = parsed.data.config;
  const fieldPermissions = getConfigFieldPermissions(readPluginManifest(slug));
  if (fieldPermissions.size > 0) {
    const store = getPluginConfigStore(slug);
    const current = await store.get();
    const next: Record<string, unknown> = { ...config };
    for (const [key, info] of fieldPermissions) {
      if (hasPermission(session, info.permission)) continue;
      if (JSON.stringify(next[key]) !== JSON.stringify(current[key])) {
        return NextResponse.json({ error: `没有修改配置项「${info.label}」的权限` }, { status: 403 });
      }
      // 双保险：锁定字段强制保留存储中的原值
      if (key in current) next[key] = current[key];
      else delete next[key];
    }
    config = next;
  }

  try {
    await getPluginConfigStore(slug).replace(config);
  } catch (err) {
    console.error('[api/console/plugins/config] failed:', err);
    return NextResponse.json({ error: '保存插件配置失败' }, { status: 500 });
  }

  resetPluginCache();
  revalidateSitePages();
  return NextResponse.json({ ok: true });
}
