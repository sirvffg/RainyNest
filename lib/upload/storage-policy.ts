// lib/upload/storage-policy.ts — 存储策略（目标存储库 + 单策略文件上限 + 后端口配置）
// 一条策略 = 一个存储后端（本地磁盘或云端）；上传只写入唯一目标（默认存储库或优先级最高的一条），
// 目标后端失败直接报错，不会自动换到其它云端。本地同样可配置，允许建多条。
// 插件提供者首次出现时自动补一条策略，保证装了插件就能用，不需要手工配置。
// 内置后端（阿里云 OSS / 腾讯云 COS / 华为云 OBS / 雨云对象存储）的凭据存在 config JSON 里，
// 接口对外只返回脱敏后的配置，密钥字段留空表示保留原值。
import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SiteSetting } from '@prisma/client';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import {
  getAttachmentStorageProviders,
  type PluginAttachmentStorage,
  type PluginStorageField,
} from '@/lib/plugin/engine';
import {
  getBuiltinDriver,
  isBuiltinProvider,
  maskBuiltinConfig,
  mergeBuiltinConfig,
  validateBuiltinConfig,
  type StorageConfig,
} from '@/lib/upload/providers';

/** 本地磁盘的保留提供者名称 */
export const LOCAL_PROVIDER = 'local';

export interface StoragePolicyView {
  id: string;
  name: string;
  displayName: string;
  provider: string;
  /** 脱敏后的后端配置（密钥字段为空字符串） */
  config: StorageConfig;
  maxSize: number;
  isDefault: boolean;
  enabled: boolean;
  priority: number;
  /** 提供者当前是否已注册（插件被卸载后为 false；内置驱动恒为 true） */
  available: boolean;
  /** 该库名下附件数量（删除前用于选择迁移 / 清理方式） */
  attachmentCount: number;
  /** 系统保留库（初始化生成的根目录本地库）：删除其它本地库时可把文件迁到这里 */
  systemReserved: boolean;
}

export interface UploadAttempt {
  policyId: string | null;
  providerName: string;
  maxSize: number;
  /** 内置后端凭据；插件提供者不使用该字段 */
  config: StorageConfig;
}

/** 解析策略里的 config JSON，只保留字符串值 */
function parsePolicyConfig(raw: string | null | undefined): StorageConfig {
  try {
    const parsed = JSON.parse(raw || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const config: StorageConfig = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') config[key] = value;
    }
    return config;
  } catch {
    return {};
  }
}

/** 已注册的插件提供者列表（失败返回空，不让存储页崩掉） */
async function pluginProviders(): Promise<PluginAttachmentStorage[]> {
  try {
    return await getAttachmentStorageProviders();
  } catch {
    return [];
  }
}

/** 已注册的插件提供者名称集合 */
async function pluginProviderNames(): Promise<Set<string>> {
  const providers = await pluginProviders();
  return new Set(providers.map((provider) => provider.name));
}

/** 提供者可不可用：本地恒可用，内置驱动恒可用，插件提供者要求已注册 */
function isProviderAvailable(provider: string, plugins: Set<string>): boolean {
  return provider === LOCAL_PROVIDER || isBuiltinProvider(provider) || plugins.has(provider);
}

/** 查找插件提供者的字段声明与校验函数 */
function findPluginProvider(
  providers: PluginAttachmentStorage[],
  provider: string
): PluginAttachmentStorage | null {
  return providers.find((item) => item.name === provider) ?? null;
}

/** 脱敏策略配置：内置后端复用原有脱敏；插件提供者按字段里的 secret 标记清空密钥 */
function maskPolicyConfig(
  provider: string,
  config: StorageConfig,
  plugin?: PluginAttachmentStorage | null
): StorageConfig {
  if (isBuiltinProvider(provider)) return maskBuiltinConfig(provider, config);
  const fields = plugin?.fields;
  if (!fields || fields.length === 0) return {};
  const masked: StorageConfig = {};
  for (const field of fields) {
    if (!(field.key in config)) continue;
    masked[field.key] = field.secret ? '' : (config[field.key] ?? '');
  }
  return masked;
}

/**
 * 合并插件提供者提交的配置：只接受字段声明里出现过的键；
 * 密钥字段留空表示保留已保存的原值；取消勾选 / 清空非密钥字段直接生效。
 */
function mergePluginConfig(
  fields: PluginStorageField[] | undefined,
  saved: StorageConfig,
  submitted: StorageConfig
): StorageConfig {
  if (!fields || fields.length === 0) return {};
  const merged: StorageConfig = {};
  for (const field of fields) {
    const next = submitted[field.key];
    if (field.secret && (!next || !String(next).trim())) {
      if (saved[field.key]) merged[field.key] = saved[field.key];
      continue;
    }
    if (next === undefined) {
      if (saved[field.key] !== undefined) merged[field.key] = saved[field.key];
      continue;
    }
    merged[field.key] = String(next);
  }
  return merged;
}

/** 校验插件提供者配置：先看必填字段，再调用插件自己的 validate */
function validatePluginConfig(
  plugin: PluginAttachmentStorage | null | undefined,
  fields: PluginStorageField[] | undefined,
  config: StorageConfig
): string | null {
  for (const field of fields ?? []) {
    if (!field.required) continue;
    if (!String(config[field.key] ?? '').trim()) {
      return `请填写「${field.label}」`;
    }
  }
  if (plugin?.validate) {
    try {
      const error = plugin.validate(config);
      if (error) return error;
    } catch (err) {
      return err instanceof Error ? err.message : '存储库配置校验失败';
    }
  }
  return null;
}

/**
 * 补齐策略记录：
 * 1. 系统保留的本地库（name=local）始终存在：初始化时自动建一条，之后被误删也会补回；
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

  // 系统保留库：没有就补一条（首条策略同时设为默认），保证本地根目录库始终可用
  if (!existing.some((row) => row.provider === LOCAL_PROVIDER && row.name === LOCAL_PROVIDER)) {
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
    // 声明了必填配置字段的存储库类型不自动建库：需要管理员在「附件库 → 新建存储库」里填完配置再创建
    if (provider.fields?.some((field) => field.required)) continue;
    const policyName = `${provider.pluginSlug}:${provider.name}`;
    if (names.has(policyName)) continue;
    await db.storagePolicy
      .create({
        data: {
          // 插件提供者可能同名，名称里带上插件 slug 保证唯一
          name: policyName,
          displayName: provider.label || provider.name,
          provider: provider.name,
          enabled: true,
          priority: 10,
        },
      })
      .catch((err) => console.error('[storage-policy] 初始化插件策略失败:', err));
    names.add(policyName);
  }
}

/** 列出所有策略（含提供者可用状态），供后台展示与上传解析共用 */
export async function listStoragePolicies(): Promise<StoragePolicyView[]> {
  await ensureStoragePolicies();
  const providers = await pluginProviders();
  const plugins = new Set(providers.map((provider) => provider.name));
  const rows = await db.storagePolicy.findMany({
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  });
  const grouped = await db.attachment.groupBy({
    by: ['policyId'],
    _count: { _all: true },
  });
  const counts = new Map<string, number>();
  for (const item of grouped) {
    if (item.policyId) counts.set(item.policyId, item._count._all);
  }
  return rows.map((row) => {
    const plugin = isBuiltinProvider(row.provider)
      ? null
      : findPluginProvider(providers, row.provider);
    return {
      id: row.id,
      name: row.name,
      displayName: row.displayName,
      provider: row.provider,
      config: maskPolicyConfig(row.provider, parsePolicyConfig(row.config), plugin),
      maxSize: row.maxSize,
      isDefault: row.isDefault,
      enabled: row.enabled,
      priority: row.priority,
      available: isProviderAvailable(row.provider, plugins),
      attachmentCount: counts.get(row.id) ?? 0,
      // 初始化时插入的根目录本地库（name=local）：系统保留库，按场景自动分目录
      systemReserved: row.provider === LOCAL_PROVIDER && row.name === LOCAL_PROVIDER,
    };
  });
}

/**
 * 解析本次上传的唯一目标存储库：
 * 1. 显式指定的策略（上传弹窗选择 / 场景配置）且启用可用时优先；
 * 2. 没有就取启用可用策略里优先级最高的一条（优先级数字越小越优先，0 最高）；
 * 3. 什么都没有就写本地磁盘。
 * 上传只写入这一个后端，失败直接报错，不再顺延到其它云端。
 */
export async function resolveUploadTarget(
  preferredPolicyId?: string | null
): Promise<UploadAttempt> {
  await ensureStoragePolicies();
  const plugins = await pluginProviderNames();
  const rows = await db.storagePolicy.findMany({
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  });
  const usable = rows.filter((row) => row.enabled && isProviderAvailable(row.provider, plugins));
  const toAttempt = (row: (typeof rows)[number]): UploadAttempt => ({
    policyId: row.id,
    providerName: row.provider,
    maxSize: row.maxSize,
    config: parsePolicyConfig(row.config),
  });
  const preferred = preferredPolicyId ? usable.find((row) => row.id === preferredPolicyId) : null;
  if (preferred) return toAttempt(preferred);
  const top = usable[0];
  if (top) return toAttempt(top);
  return { policyId: null, providerName: LOCAL_PROVIDER, maxSize: 0, config: {} };
}

/**
 * 按存储名（附件里的 storage 字段）找回后端配置：
 * 优先用附件记录的策略 ID，策略被删后退化为同提供者的第一条策略。
 */
export async function findPolicyConfigForStorage(
  storage: string,
  policyId?: string | null
): Promise<StorageConfig | null> {
  if (policyId) {
    const row = await db.storagePolicy.findUnique({ where: { id: policyId } });
    if (row && row.provider === storage) return parsePolicyConfig(row.config);
  }
  const row = await db.storagePolicy.findFirst({
    where: { provider: storage },
    orderBy: { createdAt: 'asc' },
  });
  return row ? parsePolicyConfig(row.config) : null;
}

/**
 * 测试连接用的配置：编辑已有策略时把表单值合并到已保存配置（密钥留空保留原值），
 * 新建时直接使用表单值；插件提供者按字段声明合并并校验。
 */
export async function resolveTestProviderConfig(
  provider: string,
  config: Record<string, string>,
  policyId?: string
): Promise<{ provider: string; config: StorageConfig }> {
  const providers = await pluginProviders();
  if (!policyId) {
    if (provider !== LOCAL_PROVIDER && !isBuiltinProvider(provider)) {
      const plugin = findPluginProvider(providers, provider);
      if (!plugin) throw new Error('提供者未注册');
      if (plugin.fields && plugin.fields.length > 0) {
        const merged = mergePluginConfig(plugin.fields, {}, config);
        const error = validatePluginConfig(plugin, plugin.fields, merged);
        if (error) throw new Error(error);
        return { provider, config: merged };
      }
    }
    return { provider, config };
  }
  const row = await db.storagePolicy.findUnique({ where: { id: policyId } });
  if (!row) throw new Error('策略不存在');
  if (!isBuiltinProvider(row.provider)) {
    const plugin = findPluginProvider(providers, row.provider);
    if (!plugin) throw new Error('提供者未注册');
    const merged = mergePluginConfig(plugin.fields, parsePolicyConfig(row.config), config);
    const error = validatePluginConfig(plugin, plugin.fields, merged);
    if (error) throw new Error(error);
    return { provider: row.provider, config: merged };
  }
  const merged = mergeBuiltinConfig(row.provider, parsePolicyConfig(row.config), config);
  const error = validateBuiltinConfig(row.provider, merged);
  if (error) throw new Error(error);
  return { provider: row.provider, config: merged };
}

/**
 * 解析本次请求的目标存储库：
 * 1. 请求里显式选了策略（上传弹窗）→ 必须是启用且可用的策略，否则报错；
 * 2. 没选 → 读该场景在设置里配置的存储库；
 * 3. 都没有 → 返回 null，由 resolveUploadTarget 按优先级（0 最高）选一条。
 */
export async function resolveRequestedPolicy(
  requestedId: string | null | undefined,
  scene?: string | null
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
  const sceneId = scenePolicyId(site, scene);
  if (!sceneId) return { policyId: null };
  const hit = policies.find((policy) => policy.id === sceneId);
  if (!hit || !hit.enabled || !hit.available) return { policyId: null };
  return { policyId: hit.id };
}

/** 支持在设置里单独指定存储库的上传场景 */
export type ScenePolicyScene =
  | 'attachment'
  | 'gallery'
  | 'friend_link'
  | 'moment'
  | 'post'
  | 'comment'
  | 'logo';

/** 解析插件页面场景映射（storagePolicyScenes 存 JSON 对象：sceneKey → 存储库 ID） */
export function parseScenePolicyMap(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const map: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) map[key] = value.trim();
    }
    return map;
  } catch {
    return {};
  }
}

/** 读取某个场景配置的存储库 ID：未配置或非场景返回 null（表示按优先级自动选） */
export function scenePolicyId(site: SiteSetting, scene?: string | null): string | null {
  switch (scene) {
    case 'attachment':
      return site.storagePolicyOther ?? null;
    case 'gallery':
      return site.storagePolicyGallery ?? null;
    case 'friend_link':
      return site.storagePolicyFriendLink ?? null;
    case 'moment':
      return site.storagePolicyMoment ?? null;
    case 'post':
      return site.storagePolicyPost ?? null;
    case 'comment':
      return site.storagePolicyComment ?? null;
    case 'logo':
      return site.storagePolicyAvatar ?? null;
    case 'login':
      return site.storagePolicyOther ?? null;
    default: {
      if (!scene || !scene.startsWith('plugin:')) return null;
      const map = parseScenePolicyMap(
        (site as SiteSetting & { storagePolicyScenes?: string | null }).storagePolicyScenes
      );
      return map[scene] ?? null;
    }
  }
}

export interface StoragePolicyInput {  id?: string;
  name?: string;
  displayName?: string;
  provider?: string;
  maxSize?: number;
  enabled?: boolean;
  priority?: number;
  /** 内置后端的配置；编辑时密钥字段留空表示保留原值 */
  config?: Record<string, string>;
}

/**
 * 本地库的存储位置规则：
 * 1. 留空时自动生成 UUID 目录（保证每个库独占一个目录，不跟其它库混放）；
 * 2. 与其它本地库重复时直接拒绝，避免两套配置写同一目录、删除库时互相影响。
 * 未提交 subdir 字段（undefined）时不做处理，保持原值。
 */
async function normalizeLocalSubdir(
  config: StorageConfig,
  selfId?: string
): Promise<StorageConfig> {
  if (config.subdir === undefined) return config;
  const subdir = (config.subdir || '').trim() || randomUUID();
  const others = await db.storagePolicy.findMany({
    where: {
      provider: LOCAL_PROVIDER,
      ...(selfId ? { id: { not: selfId } } : {}),
    },
    select: { config: true, displayName: true },
  });
  const conflict = others.find((row) => (parsePolicyConfig(row.config).subdir || '').trim() === subdir);
  if (conflict) {
    throw new Error(`存储位置「${subdir}」已被存储库「${conflict.displayName}」使用 请更换`);
  }
  return { ...config, subdir };
}

/** 新建 / 更新策略（只允许改已有提供者，避免写入不存在的后端） */
export async function saveStoragePolicy(input: StoragePolicyInput): Promise<StoragePolicyView> {
  const providers = await pluginProviders();
  if (input.id) {
    const row = await db.storagePolicy.findUnique({ where: { id: input.id } });
    if (!row) throw new Error('存储库不存在');
    const plugin = isBuiltinProvider(row.provider)
      ? null
      : findPluginProvider(providers, row.provider);
    // 配置：内置后端按内置字段合并校验；插件提供者按声明字段合并校验
    let nextConfig: string | undefined;
    if (isBuiltinProvider(row.provider) && input.config) {
      let merged = mergeBuiltinConfig(row.provider, parsePolicyConfig(row.config), input.config);
      if (row.provider === LOCAL_PROVIDER) merged = await normalizeLocalSubdir(merged, row.id);
      const error = validateBuiltinConfig(row.provider, merged);
      if (error) throw new Error(error);
      nextConfig = JSON.stringify(merged);
    } else if (!isBuiltinProvider(row.provider) && input.config && plugin?.fields?.length) {
      const merged = mergePluginConfig(plugin.fields, parsePolicyConfig(row.config), input.config);
      const error = validatePluginConfig(plugin, plugin.fields, merged);
      if (error) throw new Error(error);
      nextConfig = JSON.stringify(merged);
    }
    const updated = await db.storagePolicy.update({
      where: { id: input.id },
      data: {
        ...(input.displayName ? { displayName: input.displayName } : {}),
        ...(typeof input.maxSize === 'number' ? { maxSize: input.maxSize } : {}),
        ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
        ...(typeof input.priority === 'number' ? { priority: input.priority } : {}),
        ...(nextConfig ? { config: nextConfig } : {}),
      },
    });
    return {
      id: updated.id,
      name: updated.name,
      displayName: updated.displayName,
      provider: updated.provider,
      config: maskPolicyConfig(updated.provider, parsePolicyConfig(updated.config), plugin),
      maxSize: updated.maxSize,
      isDefault: updated.isDefault,
      enabled: updated.enabled,
      priority: updated.priority,
      available: true,
      attachmentCount: 0,
      systemReserved: updated.provider === LOCAL_PROVIDER && updated.name === LOCAL_PROVIDER,
    };
  }

  const provider = (input.provider || '').trim();
  if (!provider) throw new Error('缺少提供者');
  if (!isProviderAvailable(provider, new Set(providers.map((item) => item.name)))) {
    throw new Error('提供者未注册');
  }
  const plugin = isBuiltinProvider(provider) ? null : findPluginProvider(providers, provider);

  let storedConfig: StorageConfig = {};
  if (isBuiltinProvider(provider)) {
    const driver = getBuiltinDriver(provider);
    // 新建时先用字段默认值补齐，再合并用户填写内容
    const seeded: StorageConfig = {};
    for (const field of driver?.fields ?? []) {
      if (field.defaultValue) seeded[field.key] = field.defaultValue;
    }
    storedConfig = mergeBuiltinConfig(provider, seeded, input.config ?? {});
    if (provider === LOCAL_PROVIDER) storedConfig = await normalizeLocalSubdir(storedConfig);
    const error = validateBuiltinConfig(provider, storedConfig);
    if (error) throw new Error(error);
  } else if (plugin?.fields?.length) {
    const seeded: StorageConfig = {};
    for (const field of plugin.fields) {
      if (field.defaultValue) seeded[field.key] = field.defaultValue;
    }
    storedConfig = mergePluginConfig(plugin.fields, seeded, input.config ?? {});
    const error = validatePluginConfig(plugin, plugin.fields, storedConfig);
    if (error) throw new Error(error);
  }

  const created = await db.storagePolicy.create({
    data: {
      name: input.name?.trim() || `${provider}-${Date.now().toString(36)}`,
      displayName:
        input.displayName?.trim() ||
        getBuiltinDriver(provider)?.label ||
        plugin?.label ||
        provider,
      provider,
      config: JSON.stringify(storedConfig),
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
    config: maskPolicyConfig(created.provider, parsePolicyConfig(created.config), plugin),
    maxSize: created.maxSize,
    isDefault: created.isDefault,
    enabled: created.enabled,
    priority: created.priority,
    available: true,
    attachmentCount: 0,
    systemReserved: created.provider === LOCAL_PROVIDER && created.name === LOCAL_PROVIDER,
  };
}

/** 设为默认策略：同一时间只保留一条 */
export async function setDefaultStoragePolicy(id: string): Promise<void> {
  const target = await db.storagePolicy.findUnique({ where: { id } });
  if (!target) throw new Error('存储库不存在');
  await db.$transaction([
    db.storagePolicy.updateMany({ data: { isDefault: false } }),
    db.storagePolicy.update({ where: { id }, data: { isDefault: true, enabled: true } }),
  ]);
}

/** 删除策略：本地与云端一视同仁，只要求至少保留一条（全删后上传会自动写本地根目录兜底） */
export async function deleteStoragePolicy(id: string): Promise<void> {
  const target = await db.storagePolicy.findUnique({ where: { id } });
  if (!target) return;
  const total = await db.storagePolicy.count();
  if (total <= 1) throw new Error('至少保留一条存储库');
  await db.storagePolicy.delete({ where: { id } });
}
