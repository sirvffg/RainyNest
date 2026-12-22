// lib/upload/storage-policy.ts — 存储策略（提供者尝试顺序 + 单策略文件上限）
// 一条策略 = 一个存储后端；上传按 priority 从大到小依次尝试，enabled=false 跳过。
// 插件提供者首次出现时自动补一条策略，保证装了插件就能用，不需要手工配置。
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { getAttachmentStorageProviders } from '@/lib/plugin/engine';

/** 本地磁盘的保留提供者名称 */
export const LOCAL_PROVIDER = 'local';

export interface StoragePolicyView {
  id: string;
  name: string;
  displayName: string;
  provider: string;
  maxSize: number;
  isDefault: boolean;
  enabled: boolean;
  priority: number;
  /** 提供者当前是否已注册（插件被卸载后为 false） */
  available: boolean;
}

export interface UploadAttempt {
  policyId: string | null;
  providerName: string;
  maxSize: number;
}

/**
 * 补齐策略记录：
 * 1. 没有本地策略时插入默认本地策略；
 * 2. 已注册但库里没有记录的插件提供者补一条启用策略（默认最低优先级）。
 */
export async function ensureStoragePolicies(): Promise<void> {
  let providers: Awaited<ReturnType<typeof getAttachmentStorageProviders>> = [];
  try {
    providers = await getAttachmentStorageProviders();
  } catch (err) {
    console.error('[storage-policy] 读取存储提供者失败:', err);
  }

  const existing = await db.storagePolicy.findMany({ select: { name: true, provider: true } });
  const names = new Set(existing.map((row) => row.name));
  const providerNames = new Set(existing.map((row) => row.provider));

  if (!providerNames.has(LOCAL_PROVIDER)) {
    await db.storagePolicy
      .create({
        data: {
          name: LOCAL_PROVIDER,
          displayName: '本地存储',
          provider: LOCAL_PROVIDER,
          isDefault: existing.length === 0,
          enabled: true,
          priority: 0,
        },
      })
      .catch((err) => console.error('[storage-policy] 初始化本地策略失败:', err));
    names.add(LOCAL_PROVIDER);
  }

  for (const provider of providers) {
    if (names.has(provider.name)) continue;
    await db.storagePolicy
      .create({
        data: {
          // 插件提供者可能同名，名称里带上插件 slug 保证唯一
          name: `${provider.pluginSlug}:${provider.name}`,
          displayName: provider.name,
          provider: provider.name,
          enabled: true,
          priority: 10,
        },
      })
      .catch((err) => console.error('[storage-policy] 初始化插件策略失败:', err));
    names.add(`${provider.pluginSlug}:${provider.name}`);
  }
}

/** 列出所有策略（含提供者可用状态），供后台展示与上传解析共用 */
export async function listStoragePolicies(): Promise<StoragePolicyView[]> {
  await ensureStoragePolicies();
  let providers: Awaited<ReturnType<typeof getAttachmentStorageProviders>> = [];
  try {
    providers = await getAttachmentStorageProviders();
  } catch {
    providers = [];
  }
  const availableNames = new Set(providers.map((p) => p.name));
  const rows = await db.storagePolicy.findMany({
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    displayName: row.displayName,
    provider: row.provider,
    maxSize: row.maxSize,
    isDefault: row.isDefault,
    enabled: row.enabled,
    priority: row.priority,
    available: row.provider === LOCAL_PROVIDER || availableNames.has(row.provider),
  }));
}

/**
 * 解析本次上传可用的尝试顺序。
 * 指定 preferredPolicyId 时把它排到最前（仍然要求启用且提供者可用）。
 * 末尾始终补一条本地兜底：策略配错不能把上传彻底卡死。
 */
export async function resolveUploadAttempts(
  preferredPolicyId?: string | null
): Promise<UploadAttempt[]> {
  const policies = await listStoragePolicies();
  const attempts: UploadAttempt[] = [];
  const preferred = preferredPolicyId ? policies.find((policy) => policy.id === preferredPolicyId) : null;
  if (preferred && preferred.enabled && preferred.available) {
    attempts.push({
      policyId: preferred.id,
      providerName: preferred.provider,
      maxSize: preferred.maxSize,
    });
  }
  for (const policy of policies) {
    if (!policy.enabled || !policy.available) continue;
    if (preferred && policy.id === preferred.id) continue;
    attempts.push({
      policyId: policy.id,
      providerName: policy.provider,
      maxSize: policy.maxSize,
    });
  }
  if (!attempts.some((item) => item.providerName === LOCAL_PROVIDER)) {
    attempts.push({ policyId: null, providerName: LOCAL_PROVIDER, maxSize: 0 });
  }
  return attempts;
}

/** 上传来源：console 后台上传 | uc 个人主页上传（对应两套默认存储库设置） */
export type UploadScope = 'console' | 'uc';

/**
 * 解析本次请求的目标存储库：
 * 1. 请求里显式选了策略 → 必须是启用且可用的策略，否则报错；
 * 2. 没选 → 读后台设置里对应来源的默认存储库，失效时静默回退到优先级顺序。
 */
export async function resolveRequestedPolicy(
  requestedId: string | null | undefined,
  scope: UploadScope
): Promise<{ policyId: string | null; error?: string }> {
  const policies = await listStoragePolicies();
  if (requestedId) {
    const hit = policies.find((policy) => policy.id === requestedId);
    if (!hit || !hit.enabled || !hit.available) {
      return { policyId: null, error: '所选存储库不可用 请刷新后重新选择' };
    }
    return { policyId: hit.id };
  }
  const site = await getSiteSetting();
  const fallbackId = scope === 'uc' ? site.storagePolicyUser : site.storagePolicyConsole;
  if (!fallbackId) return { policyId: null };
  const hit = policies.find((policy) => policy.id === fallbackId);
  if (!hit || !hit.enabled || !hit.available) return { policyId: null };
  return { policyId: hit.id };
}

export interface StoragePolicyInput {
  id?: string;
  name?: string;
  displayName?: string;
  provider?: string;
  maxSize?: number;
  enabled?: boolean;
  priority?: number;
}

/** 新建 / 更新策略（只允许改已有提供者，避免写入不存在的后端） */
export async function saveStoragePolicy(input: StoragePolicyInput): Promise<StoragePolicyView> {
  if (input.id) {
    const updated = await db.storagePolicy.update({
      where: { id: input.id },
      data: {
        ...(input.displayName ? { displayName: input.displayName } : {}),
        ...(typeof input.maxSize === 'number' ? { maxSize: input.maxSize } : {}),
        ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
        ...(typeof input.priority === 'number' ? { priority: input.priority } : {}),
      },
    });
    return {
      id: updated.id,
      name: updated.name,
      displayName: updated.displayName,
      provider: updated.provider,
      maxSize: updated.maxSize,
      isDefault: updated.isDefault,
      enabled: updated.enabled,
      priority: updated.priority,
      available: true,
    };
  }

  const provider = (input.provider || '').trim();
  if (!provider) throw new Error('缺少提供者');
  const providers = await getAttachmentStorageProviders().catch(() => []);
  const known = provider === LOCAL_PROVIDER || providers.some((p) => p.name === provider);
  if (!known) throw new Error('提供者未注册');

  const created = await db.storagePolicy.create({
    data: {
      name: input.name?.trim() || `${provider}-${Date.now().toString(36)}`,
      displayName: input.displayName?.trim() || provider,
      provider,
      maxSize: typeof input.maxSize === 'number' ? input.maxSize : 0,
      enabled: input.enabled !== false,
      priority: typeof input.priority === 'number' ? input.priority : 0,
    },
  });
  return {
    id: created.id,
    name: created.name,
    displayName: created.displayName,
    provider: created.provider,
    maxSize: created.maxSize,
    isDefault: created.isDefault,
    enabled: created.enabled,
    priority: created.priority,
    available: true,
  };
}

/** 设为默认策略：同一时间只保留一条 */
export async function setDefaultStoragePolicy(id: string): Promise<void> {
  const target = await db.storagePolicy.findUnique({ where: { id } });
  if (!target) throw new Error('策略不存在');
  await db.$transaction([
    db.storagePolicy.updateMany({ data: { isDefault: false } }),
    db.storagePolicy.update({ where: { id }, data: { isDefault: true, enabled: true } }),
  ]);
}

/** 删除策略：至少保留一条（否则上传没有兜底后端） */
export async function deleteStoragePolicy(id: string): Promise<void> {
  const target = await db.storagePolicy.findUnique({ where: { id } });
  if (!target) return;
  const total = await db.storagePolicy.count();
  if (total <= 1) throw new Error('至少保留一条存储策略');
  await db.storagePolicy.delete({ where: { id } });
}
