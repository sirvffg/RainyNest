// app/api/console/storage-policies/route.ts — 存储策略（提供者顺序 / 单策略上限 / 默认策略）
// 读：settings:view；写：settings:update（所有写操作都在服务端二次校验权限）
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { getAttachmentStorageProviders } from '@/lib/plugin/engine';
import {
  deleteStoragePolicy,
  listStoragePolicies,
  saveStoragePolicy,
  setDefaultStoragePolicy,
} from '@/lib/upload/storage-policy';
import { probeStorageProvider } from '@/lib/upload/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const check = await requirePermission('settings:view');
  if (check) return check;

  const [policies, providers] = await Promise.all([
    listStoragePolicies(),
    getAttachmentStorageProviders().catch(() => []),
  ]);
  return NextResponse.json({
    policies,
    // 已注册的提供者（local 之外的都来自插件）
    providers: providers.map((provider) => ({
      name: provider.name,
      pluginSlug: provider.pluginSlug,
      canDelete: Boolean(provider.delete),
    })),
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
      { error: err instanceof Error ? err.message : '保存策略失败' },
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
    if (!target) return NextResponse.json({ error: '策略不存在' }, { status: 404 });
    if (target.provider === 'local') {
      return NextResponse.json({ ok: true, message: '本地存储无需探测' });
    }
    const result = await probeStorageProvider(target.provider);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '操作失败' },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 });
  try {
    await deleteStoragePolicy(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '删除策略失败' },
      { status: 400 }
    );
  }
}
