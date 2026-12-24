// app/api/console/storage-policies/route.ts — 存储策略（提供者顺序 / 单策略上限 / 默认策略）
// 读：settings:view；写：settings:update（所有写操作都在服务端二次校验权限）
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { getAttachmentStorageProviders } from '@/lib/plugin/engine';
import { getPluginPageScenes } from '@/lib/plugin/page-scenes';
import { listBuiltinDrivers } from '@/lib/upload/providers';
import {
  findPolicyConfigForStorage,
  listStoragePolicies,
  saveStoragePolicy,
  setDefaultStoragePolicy,
} from '@/lib/upload/storage-policy';
import { deleteStoragePolicyWithAttachments } from '@/lib/upload/policy-migration';
import { probeStorageProvider } from '@/lib/upload/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const check = await requirePermission('settings:view');
  if (check) return check;

  const [policies, providers, pluginScenes] = await Promise.all([
    listStoragePolicies(),
    getAttachmentStorageProviders().catch(() => []),
    getPluginPageScenes().catch(() => []),
  ]);
  return NextResponse.json({
    policies,
    // 内置云端驱动：字段声明用于新建向导渲染表单（不含任何凭据）
    drivers: listBuiltinDrivers(),
    // 已注册的插件存储库类型：名称 / 说明 / 配置字段声明（不含任何凭据）
    providers: providers.map((provider) => ({
      name: provider.name,
      label: provider.label ?? provider.name,
      description: provider.description ?? '',
      fields: provider.fields ?? [],
      pluginSlug: provider.pluginSlug,
      canDelete: Boolean(provider.delete),
    })),
    // 声明了上传的插件页面场景：设置页按页面指定存储库
    pluginScenes,
  });
}

const saveSchema = z.object({
  id: z.string().optional(),
  name: z.string().max(60).optional(),
  displayName: z.string().max(60).optional(),
  provider: z.string().max(100).optional(),
  maxSize: z.number().int().min(0).max(10 * 1024 * 1024 * 1024).optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(1000).optional(),
  /** 内置后端配置：键值都是字符串，密钥字段留空表示保留原值 */
  config: z.record(z.string(), z.string().max(2000)).optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  try {
    const policy = await saveStoragePolicy(parsed.data);
    return NextResponse.json({ ok: true, policy });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '保存存储库失败' },
      { status: 400 }
    );
  }
}

const actionSchema = z.object({
  id: z.string(),
  action: z.enum(['default', 'probe']),
});

/** 设为默认策略 / 主动探测提供者 */
export async function PUT(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  try {
    if (parsed.data.action === 'default') {
      await setDefaultStoragePolicy(parsed.data.id);
      return NextResponse.json({ ok: true });
    }
    const policies = await listStoragePolicies();
    const target = policies.find((policy) => policy.id === parsed.data.id);
    if (!target) return NextResponse.json({ error: '存储库不存在' }, { status: 404 });
    // 内置后端（本地 / OSS / COS / OBS / 雨云 / S3）用策略里保存的真实配置构造实例再探测
    const config = await findPolicyConfigForStorage(target.provider, target.id);
    const result = await probeStorageProvider(target.provider, config ?? undefined);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '操作失败' },
      { status: 400 }
    );
  }
}

const deleteSchema = z.object({
  id: z.string(),
  /** keep 只删配置 | migrate 迁移附件到目标库 | purge 连文件与记录一起删 */
  mode: z.enum(['keep', 'migrate', 'purge']).default('keep'),
  targetId: z.string().optional(),
});

export async function DELETE(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  const parsed = deleteSchema.safeParse({
    id: req.nextUrl.searchParams.get('id') ?? '',
    mode: req.nextUrl.searchParams.get('mode') ?? 'keep',
    targetId: req.nextUrl.searchParams.get('targetId') ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }
  try {
    const result = await deleteStoragePolicyWithAttachments(parsed.data.id, {
      mode: parsed.data.mode,
      targetPolicyId: parsed.data.targetId,
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '删除存储库失败' },
      { status: 400 }
    );
  }
}
