// lib/upload/service.ts — 统一上传 / 删除服务（Server-only）
// 所有上传入口（附件、评论图片、编辑器插图、插件 ctx.upload、分片上传）都经过这里，
// 保证「物理文件 / 插件远端对象 / Attachment 记录 / 审计记录」一致，任何一步失败都会回滚。
// 附件生命周期：active 正常 → trashed 回收站（文件保留，可恢复）→ 物理删除；
// 物理删除失败进入 delete_failed 并按指数退避重试，记录保留便于对账。
import 'server-only';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile, unlink, statfs, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Attachment } from '@prisma/client';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { uploadsDir } from '@/lib/paths';
import { taskDetail } from '@/lib/scheduler/log';
import { getAttachmentStorageProviders, type PluginAttachmentStorage } from '@/lib/plugin/engine';
import { getStorageQuotaMb } from '@/lib/upload/policy';
import {
  findPolicyConfigForStorage,
  LOCAL_PROVIDER,
  resolveUploadTarget,
} from '@/lib/upload/storage-policy';
import { createBuiltinProvider, isBuiltinProvider } from '@/lib/upload/providers';
import {
  buildLocalStoredName,
  isExtensionAllowed,
  localSegments,
  randomStoredName,
} from '@/lib/upload/providers/local';
import {
  UploadProviderError,
  UploadQuotaError,
  UploadSizeLimitError,
  UploadTypeNotAllowedError,
} from '@/lib/upload/errors';
import {
  loadProviderStates,
  saveProviderState,
} from '@/lib/upload/provider-state';
import { invalidatePrivateCache } from '@/lib/upload/private-cache';
import { normalizeReferenceUrl, findIndexedReferences, isReferenceIndexReady } from '@/lib/upload/url-index';
import { readImageSize } from '@/lib/upload/image-size';

/** 上传场景：决定本地落盘目录（评论图片单独归档，便于按评论清理） */
export type UploadScene =
  | 'attachment'
  | 'comment'
  /** 相册：本地根目录库按 gallery/<相册名称> 归档 */
  | 'gallery'
  /** 友链 Logo：本地根目录库放 friend_link */
  | 'friend_link'
  /** 说说：本地根目录库放 shuoshuo */
  | 'moment'
  /** 文章：本地根目录库按 posts/<年月> 归档 */
  | 'post'
  /** 登录图标：本地根目录库固定放 login */
  | 'login'
  /** 用户头像 / Logo：本地根目录库固定放 logo */
  | 'logo'
  /** 声明了上传的插件页面场景：用于「设置 → 附件 → 存储」按页面指定存储库，本地目录按普通附件归档 */
  | `plugin:${'admin' | 'uc' | 'frontend'}:${string}`;

const CONSOLE_UPLOAD_SCENES = ['attachment', 'gallery', 'friend_link', 'moment', 'post', 'login', 'logo'] as const;

/** 归一化上传场景：只接受内置场景与插件页面场景，非法值回退到 fallback */
export function normalizeUploadScene(
  raw: string | null | undefined,
  fallback: UploadScene = 'attachment'
): UploadScene {
  const value = String(raw ?? '').trim();
  if (value === 'comment') return 'comment';
  if ((CONSOLE_UPLOAD_SCENES as readonly string[]).includes(value)) {
    return value as UploadScene;
  }
  if (/^plugin:(admin|uc|frontend):[a-z0-9-]+:.{0,160}$/i.test(value)) {
    return value as UploadScene;
  }
  return fallback;
}

/** 附件状态：active 正常 | trashed 回收站 | delete_failed 物理删除失败待重试 */
export type AttachmentStatus = 'active' | 'trashed' | 'delete_failed';

/** 附件可见性：public 直读 | private 需要签名地址 */
export type AttachmentVisibility = 'public' | 'private';

export interface StoreUploadInput {
  buffer: Buffer;
  /** 原始文件名，仅用于附件库展示；落盘名随机生成 */
  filename: string;
  mimeType: string;
  /** 落盘扩展名，必须来自真实内容嗅探 */
  ext: string;
  scene?: UploadScene;
  /** 场景子目录名：相册上传时传相册名称，仅对本地根目录库生效 */
  sceneFolder?: string;
  uploaderId?: string | null;
  /** 图片宽高（sharp 或文件头解析得到） */
  width?: number | null;
  height?: number | null;
  visibility?: AttachmentVisibility;
  /** 指定首选存储策略（弹窗里选的存储库）；为空表示按策略优先级 */
  policyId?: string | null;
}

export interface StoredUpload {
  url: string;
  storage: string;
  attachmentId: string;
  /** 内容 SHA-256（复用已有附件时同样返回） */
  hash: string;
  /** 命中同内容同大小的已有附件，本次没有产生新文件 */
  deduped?: boolean;
  visibility: AttachmentVisibility;
  width?: number | null;
  height?: number | null;
}

/** 存储配额已满：由调用方按错误码 UPLOAD_QUOTA 转成 413 响应 */

type StorageProviderSet = Awaited<ReturnType<typeof getAttachmentStorageProviders>>;
/** 运行时提供者：插件提供者带 pluginSlug，内置云端驱动只有 name */
type StorageProvider = Omit<PluginAttachmentStorage, 'pluginSlug'> & { pluginSlug?: string };

/** 单个存储提供者的单次调用超时：插件挂死时不能把上传请求一起拖住 */
const PROVIDER_TIMEOUT_MS = 30_000;

/** 提供者唯一键：同名提供者按来源插件区分，避免互相污染状态记录 */
function providerKey(provider: { pluginSlug?: string; name: string }): string {
  return provider.pluginSlug ? `${provider.pluginSlug}:${provider.name}` : provider.name;
}

/** 记录最近一次失败原因：便于后台排查（不再有冷却跳过行为，失败直接报错） */
function markProviderFailed(provider: StorageProvider, err: unknown): void {
  saveProviderState(providerKey(provider), {
    coolingUntil: null,
    lastError: err instanceof Error ? err.message : String(err),
    lastErrorAt: new Date(),
  });
}

function markProviderSucceeded(provider: StorageProvider): void {
  saveProviderState(providerKey(provider), {
    coolingUntil: null,
    lastError: null,
    lastSuccessAt: new Date(),
  });
}

/** 存储提供者状态快照（后台展示用，不发真实请求） */
export interface StorageProviderStatus {
  name: string;
  pluginSlug: string;
  cooling: boolean;
  cooldownUntil: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastSuccessAt: string | null;
}

export async function getStorageProviderStatuses(): Promise<StorageProviderStatus[]> {
  let providers: StorageProviderSet = [];
  try {
    providers = await getAttachmentStorageProviders();
  } catch {
    providers = [];
  }
  // 从数据库合并状态：多实例 / 重启后依然能看到冷却与最近错误
  const states = await loadProviderStates();
  return providers.map((provider) => {
    const state = states.get(providerKey(provider));
    const coolingUntil = state?.coolingUntil ? state.coolingUntil.getTime() : 0;
    return {
      name: provider.name,
      pluginSlug: provider.pluginSlug,
      cooling: coolingUntil > Date.now(),
      cooldownUntil: coolingUntil > 0 ? new Date(coolingUntil).toISOString() : null,
      lastError: state?.lastError ?? null,
      lastErrorAt: state?.lastErrorAt ? state.lastErrorAt.toISOString() : null,
      lastSuccessAt: state?.lastSuccessAt ? state.lastSuccessAt.toISOString() : null,
    };
  });
}

/** 1x1 透明 PNG：健康探测用，内容极小且必定是合法 PNG */
const PROBE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wD/AL0AAAAASUVORK5CYII=',
  'base64'
);

/**
 * 主动探测某个存储提供者：真实上传一张 1x1 PNG，再立刻删除。
 * 插件提供者按名称查找；内置云端驱动按策略里的凭据现场构造实例。
 * 只有实现了 delete 的提供者才有意义（否则探测文件会残留在远端，只给警告）。
 */
export async function probeStorageProvider(
  name: string,
  config?: Record<string, string>
): Promise<{ ok: boolean; message: string; latencyMs?: number }> {
  let providers: StorageProviderSet = [];
  try {
    providers = await getAttachmentStorageProviders();
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '读取存储提供者失败' };
  }
  let provider: StorageProvider | undefined = providers.find((item) => item.name === name);
  if (!provider && isBuiltinProvider(name)) {
    if (!config) return { ok: false, message: '该策略尚未配置后端参数' };
    try {
      provider = createBuiltinProvider(name, config) ?? undefined;
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '后端配置不完整' };
    }
  }
  if (!provider) return { ok: false, message: '存储提供者未注册' };

  const started = Date.now();
  try {
    const result = await withTimeout(
      provider.upload(
        {
          filename: 'rainynest-healthcheck.png',
          mimeType: 'image/png',
          size: PROBE_PNG.length,
          buffer: PROBE_PNG,
        },
        { config: config ?? {} }
      ),
      `[upload] ${providerKey(provider)} 探测`
    );
    if (!result?.url || !isSafeStoredUrl(result.url)) {
      throw new Error('提供者返回了非法地址');
    }
    const latencyMs = Date.now() - started;
    markProviderSucceeded(provider);
    if (!provider.delete) {
      return {
        ok: true,
        latencyMs,
        message: `上传成功（${latencyMs}ms），但提供者未实现删除，探测文件 ${result.url} 需在其管理端清理`,
      };
    }
    const removed = await withTimeout(
      provider.delete(result.url, { config: config ?? {} }),
      `[upload] ${providerKey(provider)} 探测清理`
    ).catch(() => false);
    return {
      ok: true,
      latencyMs,
      message: removed
        ? `可用（上传 + 删除 ${latencyMs}ms）`
        : `上传成功（${latencyMs}ms），但删除失败，探测文件 ${result.url} 可能残留`,
    };
  } catch (err) {
    markProviderFailed(provider, err);
    return { ok: false, message: err instanceof Error ? err.message : '探测失败' };
  }
}

/** 单次提供者调用超时错误：超时后仍可能写成功，需要补一次远端清理 */
class ProviderTimeoutError extends Error {}

/** 给提供者调用加超时，超时按失败处理（插件是不可信外部实现） */
async function withTimeout<T>(task: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new ProviderTimeoutError(`${label} 超时（${PROVIDER_TIMEOUT_MS / 1000} 秒）`)),
          PROVIDER_TIMEOUT_MS
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 插件返回的地址只允许 http(s) 或站内绝对路径，避免 javascript: / data: 之类的地址落库 */
function isSafeStoredUrl(url: string): boolean {
  if (url.startsWith('/')) return !url.startsWith('//');
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * 展示用文件名清洗：去掉路径分隔符、控制字符与首尾的点，限制长度并统一扩展名。
 * 只影响附件库里显示的名字，落盘文件名始终是随机 ID。
 */
export function sanitizeFilename(raw: string, ext: string): string {
  const base = (raw || '').split(/[\\/]/).pop() || '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '')
    .replace(/^\.+/, '')
    .trim();
  const stem = cleaned.replace(/\.[^.]{1,12}$/, '').trim().slice(0, 80);
  return `${stem || 'upload'}.${ext}`;
}

/** 本地附件根目录：数据根下的 uploads（默认 <项目根>/data/uploads） */
export function uploadsRoot(): string {
  return uploadsDir();
}

/** 把 /uploads/... 解析成磁盘路径；越界路径一律返回 null */
export function resolveLocalUploadPath(url: string): string | null {
  const prefix = '/uploads/';
  if (!url.startsWith(prefix)) return null;
  const root = uploadsRoot();
  const file = path.resolve(root, ...url.slice(prefix.length).split('/'));
  if (!file.startsWith(root + path.sep)) return null;
  return file;
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** 写入一条附件审计记录；审计失败不影响主流程 */
async function logAttachment(data: {
  attachmentId?: string | null;
  url: string;
  action: 'upload' | 'trash' | 'restore' | 'purge' | 'delete_failed' | 'visibility' | 'exempt';
  actorId?: string | null;
  detail?: string | null;
}): Promise<void> {
  try {
    await db.attachmentLog.create({
      data: {
        attachmentId: data.attachmentId ?? null,
        url: data.url,
        action: data.action,
        actorId: data.actorId ?? null,
        detail: data.detail ?? null,
      },
    });
  } catch (err) {
    console.error('[upload] 写附件审计失败:', err);
  }
}

/**
 * 找出可复用的同内容附件：
 * 只认 active 记录；本地存储还要求文件确实还在，否则会复用一个已经丢文件的地址。
 * 私有附件不会复用给公开上传，避免把私有地址暴露出去。
 * scope 不为空时只在指定存储库内复用：既要求后端一致，指定了策略还要求策略一致，
 * 避免在 A 存储库秒传却返回同厂商 B 存储库的地址。
 */
async function findReusableAttachment(
  hash: string,
  size: number,
  visibility: AttachmentVisibility,
  scope?: { storage: string; policyId: string | null } | null
): Promise<Attachment | null> {
  const candidates = await db.attachment.findMany({
    where: {
      hash,
      size,
      status: 'active',
      visibility: visibility === 'public' ? 'public' : 'private',
      ...(scope ? { storage: scope.storage } : {}),
      ...(scope?.policyId ? { policyId: scope.policyId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  for (const candidate of candidates) {
    if (candidate.storage !== 'local') return candidate;
    const file = resolveLocalUploadPath(candidate.url);
    if (file && existsSync(file)) return candidate;
  }
  return null;
}

/** 已用存储量（字节）与配额（MB，0 = 不限制） */
/** 用量统计口径：这些状态的文件都还在磁盘上 */
const USAGE_STATUSES = ['active', 'trashed', 'delete_failed'];

/** 按附件记录重算用量（校准用，会全表聚合，只在必要时调用） */
async function sumUsageBytes(): Promise<number> {
  const agg = await db.attachment.aggregate({
    _sum: { size: true },
    where: { status: { in: USAGE_STATUSES } },
  });
  return agg._sum.size ?? 0;
}

/** 读取用量计数器：缺失或超过 24 小时未校准时，按 SUM 重算并写回 */
async function readUsageBytes(): Promise<number> {
  try {
    const row = await db.storageUsage.findUnique({ where: { id: 'global' } });
    if (row && Date.now() - row.updatedAt.getTime() < 24 * 3600_000) return Number(row.usedBytes);
  } catch (err) {
    console.error('[upload] 读取存储用量计数器失败:', err);
  }
  const used = await sumUsageBytes();
  try {
    await db.storageUsage.upsert({
      where: { id: 'global' },
      update: { usedBytes: BigInt(used) },
      create: { id: 'global', usedBytes: BigInt(used) },
    });
  } catch (err) {
    console.error('[upload] 校准存储用量计数器失败:', err);
  }
  return used;
}

/** 增量维护用量计数器；失败只记日志，读取时会按 SUM 自愈 */
export async function adjustStorageUsage(deltaBytes: number): Promise<void> {
  if (!deltaBytes) return;
  try {
    await db.storageUsage.upsert({
      where: { id: 'global' },
      update: { usedBytes: { increment: BigInt(deltaBytes) } },
      create: { id: 'global', usedBytes: BigInt(Math.max(0, deltaBytes)) },
    });
  } catch (err) {
    console.error('[upload] 更新存储用量计数器失败:', err);
  }
}

/** 每日校准：按实际记录重算用量并写回计数器 */
export async function recalibrateStorageUsage(): Promise<{ usedBytes: number }> {
  const used = await sumUsageBytes();
  await db.storageUsage.upsert({
    where: { id: 'global' },
    update: { usedBytes: BigInt(used) },
    create: { id: 'global', usedBytes: BigInt(used) },
  });
  return { usedBytes: used };
}

export async function getStorageUsage(): Promise<{ usedBytes: number; quotaMb: number }> {
  let usedBytes = 0;
  try {
    usedBytes = await readUsageBytes();
  } catch (err) {
    console.error('[upload] 统计存储用量失败:', err);
  }
  return { usedBytes, quotaMb: await getStorageQuotaMb() };
}

/** 磁盘剩余空间兜底：低于该值直接拒绝上传，避免把系统盘写满 */
const MIN_FREE_DISK_BYTES = 500 * 1024 * 1024;

/** 落盘前检查磁盘余量（statfs 不可用时放行，由写盘失败兜底） */
async function assertDiskSpace(incomingBytes: number): Promise<void> {
  try {
    await mkdir(uploadsRoot(), { recursive: true });
    const info = await statfs(uploadsRoot());
    const free = Number(info.bavail) * Number(info.bsize);
    if (free - incomingBytes < MIN_FREE_DISK_BYTES) {
      throw new UploadQuotaError(
        `磁盘剩余空间不足（可用 ${(free / 1024 / 1024).toFixed(0)}MB），请清理附件或调整数据目录所在磁盘`
      );
    }
  } catch (err) {
    if (err instanceof UploadQuotaError) throw err;
    console.warn('[upload] 磁盘余量检查不可用，跳过:', err);
  }
}

/** 配额校验：超出时抛 UploadQuotaError（调用方转 413） */
async function assertQuota(incomingBytes: number): Promise<void> {
  const { usedBytes, quotaMb } = await getStorageUsage();
  if (quotaMb > 0) {
    const limit = quotaMb * 1024 * 1024;
    if (usedBytes + incomingBytes > limit) {
      const usedMb = (usedBytes / 1024 / 1024).toFixed(1);
      throw new UploadQuotaError(
        `存储配额已满 已用 ${usedMb}MB / 上限 ${quotaMb}MB 请在「设置 → 附件」调整配额或清理附件`
      );
    }
  }
  await assertDiskSpace(incomingBytes);
}

/** 策略上限展示：把字节数转成便于阅读的 MB / KB */
function formatLimitSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / 1024 / 1024;
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)}MB`;
  }
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${bytes}B`;
}

/**
 * 统一落库存储：
 * 1. 同内容同大小的已有附件直接复用（内容哈希去重，可用后台开关关闭）；
 * 2. 只写入唯一目标存储库（显式选择 / 后台默认 / 优先级最高的一条），
 *    目标后端失败直接报错，不再自动换到其它云端；
 * 3. 写入目标后端（本地磁盘或云端对象存储），超时的远端写入会补一次删除，避免孤儿对象；
 * 4. 写 Attachment 记录，失败则删除已写入的本地文件 / 远端对象并抛出；
 * 5. 本地文件名使用随机 ID，不接受任何用户可控路径。
 */
export async function storeUpload(input: StoreUploadInput): Promise<StoredUpload> {
  const scene: UploadScene = input.scene ?? 'attachment';
  const visibility: AttachmentVisibility = input.visibility === 'private' ? 'private' : 'public';
  const buffer = input.buffer;
  const hash = sha256(buffer);
  const filename = sanitizeFilename(input.filename, input.ext);
  const site = await getSiteSetting();

  // 先解析唯一目标存储库：秒传范围若为「仅同后端」，需要知道本次目标后端是哪个
  let providers: StorageProviderSet = [];
  try {
    providers = await getAttachmentStorageProviders();
  } catch (err) {
    console.error('[upload] 读取附件存储提供者失败，回退本地存储:', err);
  }
  let target: Awaited<ReturnType<typeof resolveUploadTarget>>;
  try {
    target = await resolveUploadTarget(input.policyId ?? null);
  } catch (err) {
    console.error('[upload] 读取存储策略失败，回退本地存储:', err);
    target = { policyId: null, providerName: LOCAL_PROVIDER, maxSize: 0, config: {} };
  }

  // 秒传 / 去重开关读后台「设置 → 附件」：关闭时跳过复用，照常落盘并新建记录
  if (site.uploadDedupeEnabled !== false) {
    // 秒传范围：policy 只在本次选择的存储库内查找 | all 全站任意存储库复用
    const scope =
      site.uploadDedupeScope === 'all'
        ? null
        : { storage: target.providerName, policyId: target.policyId };
    const reusable = await findReusableAttachment(hash, buffer.length, visibility, scope);
    if (reusable) {
      return {
        url: reusable.url,
        storage: reusable.storage,
        attachmentId: reusable.id,
        hash,
        deduped: true,
        visibility: (reusable.visibility as AttachmentVisibility) ?? 'public',
        width: reusable.width,
        height: reusable.height,
      };
    }
  }

  // 配额：去重命中不占新空间，所以放在去重之后再校验
  await assertQuota(buffer.length);

  // 目标是本地磁盘：策略里的存储位置 / 命名方式 / 文件类型限制都会生效
  const isLocalTarget = target.providerName === LOCAL_PROVIDER;

  // 本地策略的文件类型限制：在落盘前拦截，避免写完再回滚
  if (isLocalTarget && !isExtensionAllowed(input.ext, target.config ?? {})) {
    throw new UploadTypeNotAllowedError(
      `当前存储策略不允许上传该类型（${input.ext}） 请在「附件库 → 存储库」中调整文件类型限制`
    );
  }

  // 本地落盘路径先算出来：pending 记录要带上目标路径，
  // 这样即使写完文件后进程崩溃，清理任务也能按记录找到并复活/清理这个文件
  const now = new Date();
  const localFolders = localSegments({
    subdir: isLocalTarget ? target.config?.subdir : undefined,
    monthFolder: isLocalTarget ? target.config?.monthFolder !== 'false' : true,
    scene: (scene.startsWith('plugin:') ? 'attachment' : scene) as Exclude<
      UploadScene,
      `plugin:${string}`
    >,
    folder: input.sceneFolder,
    now,
  });
  let stored = isLocalTarget
    ? buildLocalStoredName(input.ext, target.config ?? {}, now, input.filename)
    : randomStoredName(input.ext, now);
  let localRelativePath = [...localFolders, stored].join('/');
  // 保留原始文件名时可能撞名：同目录已有同名文件就追加短后缀，避免覆盖
  if (isLocalTarget && existsSync(path.join(uploadsRoot(), ...localFolders, stored))) {
    const dot = stored.lastIndexOf('.');
    const stem = dot > 0 ? stored.slice(0, dot) : stored;
    const suffix = dot > 0 ? stored.slice(dot) : '';
    stored = `${stem}-${Date.now().toString(36)}${suffix}`;
    localRelativePath = [...localFolders, stored].join('/');
  }

  // 先落一条 pending 记录：磁盘上不会出现「没有任何记录的文件」。
  // 进程在中途崩溃时，清理任务会用 pending 记录兜底（文件存在则复活，不存在则删记录）。
  let recordId: string;
  try {
    const pending = await db.attachment.create({
      data: {
        name: filename,
        url: '',
        mimeType: input.mimeType,
        size: buffer.length,
        storage: LOCAL_PROVIDER,
        hash,
        status: 'pending',
        scene,
        path: localRelativePath,
        width: input.width ?? null,
        height: input.height ?? null,
        visibility,
        policyId: null,
        uploaderId: input.uploaderId ?? null,
      },
    });
    recordId = pending.id;
  } catch (err) {
    console.error('[upload] 创建附件记录失败:', err);
    throw new Error('附件记录创建失败');
  }

  let url = '';
  let storage = LOCAL_PROVIDER;
  let usedProvider: StorageProvider | null = null;
  let policyId: string | null = null;
  // 插件提供者的配置上下文：上传与失败回滚都必须带同一份配置
  const providerContext = {
    config: target.config ?? {},
    policyId: target.policyId ?? null,
  };

  /** 上传失败时先清掉 pending 记录，避免留下「有记录没有文件」的残留 */
  async function failUpload(error: Error): Promise<never> {
    await db.attachment.delete({ where: { id: recordId } }).catch(() => {});
    throw error;
  }

  if (target.providerName === LOCAL_PROVIDER) {
    // 目标就是本地磁盘：策略级单文件上限同样生效
    if (target.maxSize > 0 && buffer.length > target.maxSize) {
      await db.attachment.delete({ where: { id: recordId } }).catch(() => {});
      throw new UploadSizeLimitError(
        `文件超过当前存储策略的单文件上限（${formatLimitSize(target.maxSize)}） 请在「设置 → 附件」的存储策略中调整上限`
      );
    }
    policyId = target.policyId;
  } else {
    if (target.maxSize > 0 && buffer.length > target.maxSize) {
      await db.attachment.delete({ where: { id: recordId } }).catch(() => {});
      throw new UploadSizeLimitError(
        `文件超过所选存储库的单文件上限（${formatLimitSize(target.maxSize)}） 请更换存储库或调整上限`
      );
    }

    let provider: StorageProvider | undefined = providers.find(
      (item) => item.name === target.providerName
    );
    // 内置云端后端（OSS / COS / OBS / 雨云 / S3）：按策略里的凭据现场构造实例
    if (!provider && isBuiltinProvider(target.providerName)) {
      try {
        provider = createBuiltinProvider(target.providerName, target.config ?? {}) ?? undefined;
      } catch (err) {
        return failUpload(
          new UploadProviderError(err instanceof Error ? err.message : '所选存储库配置不完整')
        );
      }
    }
    if (!provider) {
      return failUpload(new UploadProviderError('所选存储库的后端未注册 请检查插件是否仍在启用'));
    }

    const task = provider.upload(
      {
        filename,
        mimeType: input.mimeType,
        size: buffer.length,
        buffer,
      },
      providerContext
    );
    try {
      const result = await withTimeout(task, `[upload] ${providerKey(provider)} 上传`);
      if (!result?.url || !isSafeStoredUrl(result.url)) {
        throw new Error(`返回了非法地址：${result?.url ?? '(空)'}`);
      }
      url = result.url;
      storage = provider.name;
      usedProvider = provider;
      policyId = target.policyId;
      markProviderSucceeded(provider);
    } catch (err) {
      // 只写选定的存储库：失败直接报错，不再自动换到其它后端
      markProviderFailed(provider, err);
      console.warn(`[upload] 存储提供者 ${providerKey(provider)} 上传失败:`, err);
      if (err instanceof ProviderTimeoutError) {
        // 超时后远端可能仍在写：等它写完立刻删掉，避免远端出现无人认领的对象
        task
          .then(async (late) => {
            if (!late?.url || !provider.delete) return;
            await provider.delete(late.url, providerContext).catch(() => {});
            console.warn(`[upload] 已清理超时后迟到的远端对象：${late.url}`);
          })
          .catch(() => {});
      }
      task.catch(() => {});
      const reason = err instanceof Error ? err.message : String(err);
      return failUpload(new UploadProviderError(`上传到 ${provider.name} 失败：${reason}`));
    }
  }

  let localPath: string | null = null;
  let relativePath: string | null = null;
  if (!url) {
    const dir = path.join(uploadsRoot(), ...localFolders);
    try {
      await mkdir(dir, { recursive: true });
      localPath = path.join(dir, stored);
      await writeFile(localPath, buffer);
    } catch (err) {
      await db.attachment.delete({ where: { id: recordId } }).catch(() => {});
      console.error('[upload] 写入本地文件失败:', err);
      throw err;
    }
    relativePath = localRelativePath;
    url = `/uploads/${relativePath}`;
    storage = LOCAL_PROVIDER;
  }

  try {
    await db.attachment.update({
      where: { id: recordId },
      data: { url, storage, path: relativePath, policyId, status: 'active' },
    });
    // 记录进入 active 才计入用量：文件此时已确实落盘（本地）或已在远端
    await adjustStorageUsage(buffer.length);
    await logAttachment({
      attachmentId: recordId,
      url,
      action: 'upload',
      actorId: input.uploaderId ?? null,
      detail: `${scene}/${storage}${policyId ? '' : ' (无策略)'}`,
    });
    // 新记录可能覆盖同地址的旧判定（例如同一文件先公开后私有）
    invalidatePrivateCache(url);
    return {
      url,
      storage,
      attachmentId: recordId,
      hash,
      visibility,
      width: input.width ?? null,
      height: input.height ?? null,
    };
  } catch (err) {
    // 一致性回滚：记录写不进去就把刚刚产生的文件 / 远端对象删掉，避免「有文件无记录」
    console.error('[upload] attachment record failed, rolling back:', err);
    if (localPath) {
      await unlink(localPath).catch(() => {});
    } else if (usedProvider?.delete && url) {
      // 回滚失败只记日志：远端残留由存储端策略兜底，不掩盖原始错误
      await withTimeout(
        usedProvider.delete(url, providerContext),
        `[upload] ${providerKey(usedProvider)} 回滚删除`
      ).catch((rollbackErr) => console.error('[upload] 回滚远端文件失败:', rollbackErr));
    }
    await db.attachment.delete({ where: { id: recordId } }).catch(() => {});
    throw new Error('附件记录写入失败，已回滚本次上传');
  }
}

export interface AttachmentReference {
  /** 引用来源类型，用于前端提示 */
  type:
    | 'post'
    | 'page'
    | 'moment'
    | 'comment'
    | 'photo'
    | 'user'
    | 'gallery'
    | 'link'
    | 'menu'
    | 'setting'
    | 'theme'
    | 'plugin';
  label: string;
  id: string;
  title?: string | null;
}

function describe(type: AttachmentReference['type'], title?: string | null): string {
  const names: Record<AttachmentReference['type'], string> = {
    post: '文章',
    page: '页面',
    moment: '说说',
    comment: '评论',
    photo: '图库图片',
    user: '用户头像',
    gallery: '相册封面',
    link: '友链图标',
    menu: '菜单图标',
    setting: '站点设置',
    theme: '主题配置',
    plugin: '插件配置',
  };
  return title ? `${names[type]}「${title}」` : names[type];
}

/**
 * 扫描仍在使用该附件地址的内容，删除前用于一致性检查。
 * 除内容表外，必须覆盖站点设置（logo / favicon）、主题与插件配置、菜单图标，
 * 否则这些位置引用的图片会被当成孤儿附件清掉。
 */
export async function findAttachmentReferences(url: string): Promise<AttachmentReference[]> {
  // 高频大表（文章 / 页面 / 说说 / 评论）走 URL 索引；索引未就绪时退回 LIKE 扫描。
  // 小表（图库 / 用户 / 相册 / 友链 / 菜单 / 设置 / 主题 / 插件）数据量小，始终直接查。
  const normalized = normalizeReferenceUrl(url);
  const indexReady = normalized !== null && (await isReferenceIndexReady().catch(() => false));

  const smallTables = Promise.all([
    db.photo.findMany({ where: { url }, select: { id: true, title: true }, take: 10 }),
    db.user.findMany({
      where: { avatar: url },
      select: { id: true, displayName: true, username: true },
      take: 10,
    }),
    db.gallery.findMany({ where: { coverImage: url }, select: { id: true, title: true }, take: 10 }),
    db.link.findMany({ where: { logo: url }, select: { id: true, name: true }, take: 10 }),
    db.menu.findMany({ where: { icon: url }, select: { id: true, name: true }, take: 10 }),
    db.siteSetting.findMany({
      where: { OR: [{ logo: url }, { favicon: url }] },
      select: { id: true, title: true },
      take: 5,
    }),
    db.theme.findMany({ where: { config: { contains: url } }, select: { id: true, name: true }, take: 5 }),
    db.plugin.findMany({ where: { config: { contains: url } }, select: { id: true, name: true }, take: 5 }),
  ]);

  let posts: Array<{ id: string; title: string }> = [];
  let pages: Array<{ id: string; title: string }> = [];
  let moments: Array<{ id: string }> = [];
  let comments: Array<{ id: string }> = [];

  if (indexReady && normalized) {
    const indexed = await findIndexedReferences([normalized]);
    const byType = (type: string) =>
      indexed.filter((row) => row.sourceType === type).map((row) => row.sourceId).slice(0, 10);
    const [postIds, pageIds, momentIds, commentIds] = [
      byType('post'),
      byType('page'),
      byType('moment'),
      byType('comment'),
    ];
    const [postRows, pageRows, momentRows, commentRows] = await Promise.all([
      postIds.length
        ? db.post.findMany({ where: { id: { in: postIds } }, select: { id: true, title: true }, take: 10 })
        : Promise.resolve([]),
      pageIds.length
        ? db.page.findMany({ where: { id: { in: pageIds } }, select: { id: true, title: true }, take: 10 })
        : Promise.resolve([]),
      // 索引里可能残留已删除内容的行：按 id 回查过滤掉，避免误判「仍被引用」
      momentIds.length
        ? db.moment.findMany({ where: { id: { in: momentIds } }, select: { id: true }, take: 10 })
        : Promise.resolve([]),
      commentIds.length
        ? db.comment.findMany({ where: { id: { in: commentIds } }, select: { id: true }, take: 10 })
        : Promise.resolve([]),
    ]);
    posts = postRows;
    pages = pageRows;
    moments = momentRows;
    comments = commentRows;
  } else {
    const [postRows, pageRows, momentRows, commentRows] = await Promise.all([
      db.post.findMany({
        where: { OR: [{ content: { contains: url } }, { coverImage: url }] },
        select: { id: true, title: true },
        take: 10,
      }),
      db.page.findMany({ where: { content: { contains: url } }, select: { id: true, title: true }, take: 10 }),
      db.moment.findMany({
        where: { OR: [{ images: { contains: url } }, { content: { contains: url } }] },
        select: { id: true },
        take: 10,
      }),
      db.comment.findMany({ where: { content: { contains: url } }, select: { id: true }, take: 10 }),
    ]);
    posts = postRows;
    pages = pageRows;
    moments = momentRows;
    comments = commentRows;
  }

  const [photos, users, galleries, links, menus, settings, themes, plugins] = await smallTables;

  return [
    ...posts.map((p) => ({ type: 'post' as const, id: p.id, title: p.title, label: describe('post', p.title) })),
    ...pages.map((p) => ({ type: 'page' as const, id: p.id, title: p.title, label: describe('page', p.title) })),
    ...moments.map((m) => ({ type: 'moment' as const, id: m.id, label: describe('moment') })),
    ...comments.map((c) => ({ type: 'comment' as const, id: c.id, label: describe('comment') })),
    ...photos.map((p) => ({ type: 'photo' as const, id: p.id, title: p.title, label: describe('photo', p.title) })),
    ...users.map((u) => ({
      type: 'user' as const,
      id: u.id,
      title: u.displayName || u.username,
      label: describe('user', u.displayName || u.username),
    })),
    ...galleries.map((g) => ({
      type: 'gallery' as const,
      id: g.id,
      title: g.title,
      label: describe('gallery', g.title),
    })),
    ...links.map((l) => ({ type: 'link' as const, id: l.id, title: l.name, label: describe('link', l.name) })),
    ...menus.map((m) => ({ type: 'menu' as const, id: m.id, title: m.name, label: describe('menu', m.name) })),
    ...settings.map((s) => ({
      type: 'setting' as const,
      id: s.id,
      title: s.title,
      label: describe('setting', 'logo / favicon'),
    })),
    ...themes.map((t) => ({ type: 'theme' as const, id: t.id, title: t.name, label: describe('theme', t.name) })),
    ...plugins.map((p) => ({
      type: 'plugin' as const,
      id: p.id,
      title: p.name,
      label: describe('plugin', p.name),
    })),
  ];
}

/**
 * 批量判断附件是否仍被引用（附件库列表「使用中」标记用）。
 * 索引就绪时站内附件改查 ContentUrl，一次索引查询覆盖整页 URL；
 * 索引未就绪或地址无法归一化时，退回原来的批量 LIKE 查询。
 * 远程存储（OSS / COS 等）的绝对地址不进索引，始终单独走 LIKE 判定。
 */
export async function findReferencedUrls(urls: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  const list = [...new Set(urls.filter(Boolean))];
  if (list.length === 0) return found;

  const mark = (texts: Array<string | null | undefined>) => {
    const haystack = texts.filter(Boolean).join('\n');
    if (!haystack) return;
    for (const url of list) if (haystack.includes(url)) found.add(url);
  };

  const containsAny = (field: 'content' | 'images' | 'config', target: string[] = list) =>
    target.map((url) => ({ [field]: { contains: url } }));

  // 原始地址 → 归一化地址（用于索引查询）
  const normalizedMap = new Map<string, string>();
  for (const url of list) {
    const normalized = normalizeReferenceUrl(url);
    if (normalized) normalizedMap.set(url, normalized);
  }
  const indexReady = normalizedMap.size > 0 && (await isReferenceIndexReady().catch(() => false));
  // 远程存储地址：归一化函数只收录 /uploads/，这里单独按绝对地址做包含匹配
  const remoteList = list.filter((url) => /^https?:\/\//i.test(url));

  // 小表数据量小，始终直接查
  const smallTables = Promise.all([
    db.photo.findMany({ where: { url: { in: list } }, select: { url: true } }),
    db.user.findMany({ where: { avatar: { in: list } }, select: { avatar: true } }),
    db.gallery.findMany({ where: { coverImage: { in: list } }, select: { coverImage: true } }),
    db.link.findMany({ where: { logo: { in: list } }, select: { logo: true } }),
    db.menu.findMany({ where: { icon: { in: list } }, select: { icon: true } }),
    db.siteSetting.findMany({ select: { logo: true, favicon: true } }),
    db.theme.findMany({ where: { OR: containsAny('config') }, select: { config: true } }),
    db.plugin.findMany({ where: { OR: containsAny('config') }, select: { config: true } }),
  ]);

  try {
    if (indexReady) {
      // 四张大表：一次按 url 查索引，不再对正文做包含匹配
      const hits = await db.contentUrl.findMany({
        where: { url: { in: [...new Set(normalizedMap.values())] } },
        select: { url: true },
      });
      const hitSet = new Set(hits.map((row) => row.url));
      for (const [original, normalized] of normalizedMap) {
        if (hitSet.has(normalized)) found.add(original);
      }
    } else {
      const [posts, pages, moments, comments] = await Promise.all([
        db.post.findMany({
          where: { OR: [...containsAny('content'), { coverImage: { in: list } }] },
          select: { content: true, coverImage: true },
        }),
        db.page.findMany({ where: { OR: containsAny('content') }, select: { content: true } }),
        db.moment.findMany({
          where: { OR: [...containsAny('images'), ...containsAny('content')] },
          select: { content: true, images: true },
        }),
        db.comment.findMany({ where: { OR: containsAny('content') }, select: { content: true } }),
      ]);
      for (const row of posts) mark([row.content, row.coverImage]);
      for (const row of pages) mark([row.content]);
      for (const row of moments) mark([row.content, row.images]);
      for (const row of comments) mark([row.content]);
    }

    // 远程存储地址：索引里没有，按绝对地址直接匹配四张大表
    if (remoteList.length > 0) {
      const [remotePosts, remotePages, remoteMoments, remoteComments] = await Promise.all([
        db.post.findMany({
          where: { OR: [...containsAny('content', remoteList), { coverImage: { in: remoteList } }] },
          select: { content: true, coverImage: true },
        }),
        db.page.findMany({
          where: { OR: containsAny('content', remoteList) },
          select: { content: true },
        }),
        db.moment.findMany({
          where: { OR: [...containsAny('images', remoteList), ...containsAny('content', remoteList)] },
          select: { content: true, images: true },
        }),
        db.comment.findMany({
          where: { OR: containsAny('content', remoteList) },
          select: { content: true },
        }),
      ]);
      for (const row of remotePosts) mark([row.content, row.coverImage]);
      for (const row of remotePages) mark([row.content]);
      for (const row of remoteMoments) mark([row.content, row.images]);
      for (const row of remoteComments) mark([row.content]);
    }

    const [photos, users, galleries, links, menus, settings, themes, plugins] = await smallTables;
    for (const row of photos) mark([row.url]);
    for (const row of users) mark([row.avatar]);
    for (const row of galleries) mark([row.coverImage]);
    for (const row of links) mark([row.logo]);
    for (const row of menus) mark([row.icon]);
    for (const row of settings) mark([row.logo, row.favicon]);
    for (const row of themes) mark([row.config]);
    for (const row of plugins) mark([row.config]);
  } catch (err) {
    console.error('[upload] 批量引用检查失败:', err);
  }
  return found;
}

export type DeleteAttachmentResult =
  | { ok: true; trashed?: boolean }
  | {
      ok: false;
      status: number;
      error: string;
      references?: AttachmentReference[];
      /** 物理删除失败已排期重试（记录保留），前端可提示「稍后自动重试」 */
      pending?: boolean;
    };

/** 恢复 / 物理删除 / 可见性操作的结果；引用清单用于前端二次确认 */
export type AttachmentOperationResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      error: string;
      pending?: boolean;
      references?: AttachmentReference[];
    };

/**
 * 统一删除附件：
 * 1. 默认先做引用检查，仍被内容引用时返回 409 与引用清单（force 可跳过）；
 * 2. 默认只移入回收站（status=trashed，文件保留），由定时任务超期清理，误删可恢复；
 * 3. permanent=true 时物理删除：本地 unlink（ENOENT 忽略）/ 按 storage 回查 provider 调用 delete；
 * 4. 物理删除失败进入 delete_failed 并按指数退避重试，记录保留便于对账。
 */
export async function deleteAttachment(
  id: string,
  opts: { force?: boolean; permanent?: boolean; actorId?: string | null } = {}
): Promise<DeleteAttachmentResult> {
  const attachment = await db.attachment.findUnique({ where: { id } });
  if (!attachment) return { ok: false, status: 404, error: '附件不存在' };

  if (!opts.force) {
    const references = await findAttachmentReferences(attachment.url);
    if (references.length > 0) {
      return { ok: false, status: 409, error: '附件仍被内容引用', references };
    }
  }

  if (!opts.permanent) {
    if (attachment.status === 'trashed') return { ok: true, trashed: true };
    try {
      await db.attachment.update({
        where: { id },
        data: { status: 'trashed', deletedAt: new Date() },
      });
    } catch (err) {
      console.error('[upload] 移入回收站失败:', err);
      return { ok: false, status: 500, error: '移入回收站失败，请重试' };
    }
    await logAttachment({
      attachmentId: id,
      url: attachment.url,
      action: 'trash',
      actorId: opts.actorId ?? null,
    });
    return { ok: true, trashed: true };
  }

  const purged = await purgeAttachment(id, opts.actorId);
  if (!purged.ok) {
    return { ok: false, status: purged.status, error: purged.error, pending: purged.pending };
  }
  return { ok: true };
}

/** 删除失败退避：2^attempts 分钟，最长 6 小时 */
function retryDelayMs(attempts: number): number {
  const minutes = Math.min(2 ** attempts, 6 * 60);
  return minutes * 60_000;
}

/** 物理删除失败：记录保留并进入退避重试，避免「文件还在但记录没了」 */
async function markDeleteFailed(
  attachment: { id: string; url: string },
  previousAttempts: number,
  status: number,
  error: string
): Promise<AttachmentOperationResult> {
  const attempts = previousAttempts + 1;
  const nextRetryAt = new Date(Date.now() + retryDelayMs(attempts));
  try {
    await db.attachment.update({
      where: { id: attachment.id },
      data: { status: 'delete_failed', deleteAttempts: attempts, nextRetryAt },
    });
  } catch (err) {
    console.error('[upload] 标记删除失败状态时出错:', err);
  }
  await logAttachment({
    attachmentId: attachment.id,
    url: attachment.url,
    action: 'delete_failed',
    detail: error,
  });
  return { ok: false, status, error, pending: true };
}

/**
 * 删除物理文件（本地磁盘或插件远端对象）。
 * 本地文件不存在（ENOENT）视为一致；远端提供者缺失 / 未实现 delete / 返回 false 都算失败。
 */
async function removePhysicalFile(attachment: {
  url: string;
  storage: string;
  policyId?: string | null;
}): Promise<AttachmentOperationResult> {
  if (attachment.storage === LOCAL_PROVIDER) {
    // 本地记录但地址不是站内上传目录（外链等）：没有本机文件可删
    if (!attachment.url.startsWith('/uploads/')) return { ok: true };
    const file = resolveLocalUploadPath(attachment.url);
    if (!file) return { ok: false, status: 400, error: '附件地址不在上传目录内' };
    try {
      await unlink(file);
    } catch (err) {
      // 文件已不存在视为一致，其余删除失败保留记录
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        console.error('[upload] 删除本地文件失败:', err);
        return { ok: false, status: 500, error: '本地文件删除失败，请稍后重试' };
      }
    }
    return { ok: true };
  }

  let providers: StorageProviderSet = [];
  try {
    providers = await getAttachmentStorageProviders();
  } catch (err) {
    console.error('[upload] 读取附件存储提供者失败:', err);
    return { ok: false, status: 502, error: '存储提供者不可用，无法删除远端文件' };
  }
  // 必须由写入时的同一个 provider 删除，否则远端对象会变成孤儿
  let provider: StorageProvider | undefined = providers.find((p) => p.name === attachment.storage);
  const storageConfig = await findPolicyConfigForStorage(
    attachment.storage,
    attachment.policyId ?? null
  ).catch(() => null);
  if (!provider && isBuiltinProvider(attachment.storage)) {
    if (!storageConfig) return { ok: false, status: 400, error: '存储策略已删除，无法确认远端对象地址' };
    try {
      provider = createBuiltinProvider(attachment.storage, storageConfig) ?? undefined;
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : '存储配置不完整，无法删除远端文件',
      };
    }
  }
  if (!provider) return { ok: false, status: 502, error: '存储提供者不可用，无法删除远端文件' };
  if (!provider.delete) {
    return { ok: false, status: 400, error: '当前存储提供者不支持删除，请在其管理端清理' };
  }
  const deleted = await withTimeout(
    provider.delete(attachment.url, { config: storageConfig ?? {}, policyId: attachment.policyId ?? null }),
    `[upload] ${providerKey(provider)} 删除`
  ).catch((err) => {
    console.error('[upload] provider.delete failed:', err);
    return false;
  });
  if (!deleted) return { ok: false, status: 502, error: '远端文件删除失败，请稍后重试' };
  return { ok: true };
}

/**
 * 物理删除文件并删除记录（回收站清理与永久删除共用）。
 * 调用方负责引用检查：本函数不看内容是否还在引用这张图。
 */
export async function purgeAttachment(
  id: string,
  actorId?: string | null
): Promise<AttachmentOperationResult> {
  const attachment = await db.attachment.findUnique({ where: { id } });
  if (!attachment) return { ok: true };

  const removed = await removePhysicalFile(attachment);
  if (!removed.ok) {
    return markDeleteFailed(
      { id, url: attachment.url },
      attachment.deleteAttempts,
      removed.status,
      removed.error
    );
  }

  try {
    await db.attachment.delete({ where: { id } });
  } catch (err) {
    console.error('[upload] 删除附件记录失败:', err);
    return { ok: false, status: 500, error: '附件记录删除失败，请重试' };
  }
  await logAttachment({
    attachmentId: id,
    url: attachment.url,
    action: 'purge',
    actorId: actorId ?? null,
    detail: attachment.storage,
  });
  // 物理文件已删除：同步扣减用量计数器（失败由读取时的校准兜底）
  await adjustStorageUsage(-attachment.size);
  // 记录已删除：清掉私有判定缓存，避免继续按旧状态拦截
  invalidatePrivateCache(attachment.url);
  return { ok: true };
}

/**
 * 从回收站恢复（或把待重试的失败记录复位）：重新变为 active，清空删除痕迹。
 * 恢复前先确认文件还在：本地存储校验磁盘文件，否则恢复出来就是死链。
 * （插件提供者没有 head 接口，无法探测远端对象，只能信任记录。）
 */
export async function restoreAttachment(
  id: string,
  actorId?: string | null
): Promise<AttachmentOperationResult> {
  const attachment = await db.attachment.findUnique({ where: { id } });
  if (!attachment) return { ok: false, status: 404, error: '附件不存在' };

  if (attachment.storage === LOCAL_PROVIDER && attachment.url.startsWith('/uploads/')) {
    const file = resolveLocalUploadPath(attachment.url);
    if (!file || !existsSync(file)) {
      return {
        ok: false,
        status: 409,
        error: '文件已丢失，无法恢复；可改为「彻底删除」清理这条记录',
      };
    }
  }

  let url = '';
  try {
    const updated = await db.attachment.update({
      where: { id },
      data: { status: 'active', deletedAt: null, deleteAttempts: 0, nextRetryAt: null },
    });
    url = updated.url;
  } catch (err) {
    // P2025：记录不存在
    if ((err as { code?: string })?.code === 'P2025') {
      return { ok: false, status: 404, error: '附件不存在' };
    }
    console.error('[upload] 恢复附件失败:', err);
    return { ok: false, status: 500, error: '恢复附件失败，请重试' };
  }
  await logAttachment({ attachmentId: id, url, action: 'restore', actorId: actorId ?? null });
  return { ok: true };
}

/**
 * 修改附件可见性（public / private），并记审计。
 * 1. 可见性按「地址」生效：同一 URL 的所有记录一起改，避免一条私密全锁死 / 一条公开解不开；
 * 2. 设为私密前做引用检查：仍被文章 / 设置 / 主题 / 插件引用时拒绝（force 可强制），
 *    否则这些位置的图片会因缺少签名而 403。
 */
export async function setAttachmentVisibility(
  id: string,
  visibility: AttachmentVisibility,
  actorId?: string | null,
  opts: { force?: boolean } = {}
): Promise<AttachmentOperationResult> {
  const attachment = await db.attachment.findUnique({ where: { id } });
  if (!attachment) return { ok: false, status: 404, error: '附件不存在' };

  if (visibility === 'private' && !opts.force) {
    const references = await findAttachmentReferences(attachment.url);
    if (references.length > 0) {
      return {
        ok: false,
        status: 409,
        error: '附件仍被内容引用，设为私密会让这些位置图片失效',
        references,
      };
    }
  }

  try {
    await db.attachment.updateMany({
      where: { url: attachment.url },
      data: { visibility },
    });
  } catch (err) {
    console.error('[upload] 修改附件可见性失败:', err);
    return { ok: false, status: 500, error: '修改可见性失败' };
  }
  await logAttachment({
    attachmentId: id,
    url: attachment.url,
    action: 'visibility',
    actorId: actorId ?? null,
    detail: visibility,
  });
  // 立即失效中间件的私有判定缓存，避免刚设为私有还能直接访问
  invalidatePrivateCache(attachment.url);
  return { ok: true };
}

/**
 * 切换附件「豁免自动清理」：豁免后孤儿清理不会把它移入回收站，
 * 回收站清理也不会物理删除；手动移入回收站 / 彻底删除不受影响。
 * 按地址生效（同一 URL 的记录一起改），避免同一文件复用时出现一半豁免。
 */
export async function setAttachmentCleanupExempt(
  id: string,
  exempt: boolean,
  actorId?: string | null
): Promise<AttachmentOperationResult> {
  const attachment = await db.attachment.findUnique({ where: { id } });
  if (!attachment) return { ok: false, status: 404, error: '附件不存在' };

  try {
    await db.attachment.updateMany({
      where: { url: attachment.url },
      data: { cleanupExempt: exempt },
    });
  } catch (err) {
    console.error('[upload] 修改豁免清理标记失败:', err);
    return { ok: false, status: 500, error: '修改豁免清理失败' };
  }
  await logAttachment({
    attachmentId: id,
    url: attachment.url,
    action: 'exempt',
    actorId: actorId ?? null,
    detail: exempt ? 'on' : 'off',
  });
  return { ok: true };
}

/**
 * 补齐历史图片的宽高：老记录 width/height 为空时按磁盘文件头补算并写回。
 * 列表接口调用，只处理本地存储的位图，文件缺失或格式不支持时静默跳过。
 */
export async function backfillImageDimensions<
  T extends {
    id: string;
    url: string;
    mimeType: string | null;
    storage: string;
    width: number | null;
    height: number | null;
  },
>(rows: T[]): Promise<void> {
  const targets = rows.filter(
    (row) =>
      !!row.mimeType &&
      row.mimeType.startsWith('image/') &&
      !row.mimeType.includes('svg') &&
      row.storage === LOCAL_PROVIDER &&
      (!row.width || !row.height) &&
      row.url.startsWith('/uploads/')
  );
  if (targets.length === 0) return;

  const root = uploadsDir();
  for (const row of targets) {
    try {
      const relative = decodeURIComponent(row.url.slice('/uploads/'.length).split('?')[0]);
      const file = path.join(root, ...relative.split('/'));
      // 防止记录里的路径越界到数据目录之外
      if (!file.startsWith(root)) continue;
      const size = readImageSize(await readFile(file));
      if (!size) continue;
      await db.attachment.update({
        where: { id: row.id },
        data: { width: size.width, height: size.height },
      });
      row.width = size.width;
      row.height = size.height;
    } catch {
      // 文件丢失或解析失败：保持为空，不影响列表返回
    }
  }
}

export interface PendingCleanupResult {
  scanned: number;
  revived: number;
  removed: number;
  failed: number;
}

/**
 * 清理崩溃残留的 pending 记录（上传中途进程退出）。
 * 本地文件存在说明只是没来得及置 active，直接复活并补计用量；
 * 文件不存在则删记录，远端对象尽量调用 provider.delete 清掉。
 */
export async function cleanupPendingAttachments(
  olderThanMinutes = 10,
  limit = 100
): Promise<PendingCleanupResult> {
  const cutoff = new Date(Date.now() - Math.max(1, olderThanMinutes) * 60_000);
  const rows = await db.attachment.findMany({
    where: { status: 'pending', createdAt: { lt: cutoff } },
    orderBy: { createdAt: 'asc' },
    take: Math.max(1, limit),
  });

  const result: PendingCleanupResult = { scanned: rows.length, revived: 0, removed: 0, failed: 0 };
  let providers: StorageProviderSet | null = null;

  for (const row of rows) {
    try {
      // 本地文件还在：把记录补成 active，地址按 path 还原
      if (row.path) {
        const file = resolveLocalUploadPath(`/uploads/${row.path}`);
        if (file && existsSync(file)) {
          const url = `/uploads/${row.path}`;
          await db.attachment.update({
            where: { id: row.id },
            data: { status: 'active', url, storage: LOCAL_PROVIDER },
          });
          await adjustStorageUsage(row.size);
          await logAttachment({
            attachmentId: row.id,
            url,
            action: 'restore',
            detail: 'pending 清理：文件存在，已复活',
          });
          invalidatePrivateCache(url);
          result.revived += 1;
          taskDetail(`复活 ${url}（文件仍在，记录改回 active）`);
          continue;
        }
      }

      // 远端对象：记录里已有 URL 时尽力删除
      if (row.url && row.storage !== LOCAL_PROVIDER) {
        providers ??= await getAttachmentStorageProviders().catch(() => []);
        let provider: StorageProvider | undefined = providers.find((item) => item.name === row.storage);
        const config = await findPolicyConfigForStorage(row.storage, row.policyId).catch(() => null);
        if (!provider && isBuiltinProvider(row.storage)) {
          if (config) {
            provider = createBuiltinProvider(row.storage, config) ?? undefined;
          }
        }
        if (provider?.delete) {
          await withTimeout(
            provider.delete(row.url, { config: config ?? {}, policyId: row.policyId ?? null }),
            `[upload] 清理 pending 远端对象`
          ).catch(() => {});
        }
      }

      await db.attachment.delete({ where: { id: row.id } });
      result.removed += 1;
      taskDetail(`删除残留记录 ${row.url || row.path || row.id}（物理文件不存在）`);
    } catch (err) {
      console.error('[upload] 清理 pending 附件失败:', row.id, err);
      result.failed += 1;
      taskDetail(`清理失败 ${row.url || row.id}：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return result;
}

export interface DeleteRetryResult {
  /** 本轮到期待重试的数量 */
  scanned: number;
  purged: number;
  failed: number;
}

/** 重试物理删除失败的附件：只取 nextRetryAt 已到期的记录，逐条重新删除 */
export async function retryFailedDeletes(limit = 20): Promise<DeleteRetryResult> {
  const now = new Date();
  const rows = await db.attachment.findMany({
    where: {
      status: 'delete_failed',
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    },
    orderBy: { nextRetryAt: 'asc' },
    take: Math.max(1, limit),
    select: { id: true, url: true },
  });

  const result: DeleteRetryResult = { scanned: rows.length, purged: 0, failed: 0 };
  for (const row of rows) {
    const out = await purgeAttachment(row.id);
    if (out.ok) {
      result.purged += 1;
      taskDetail(`重试删除成功 ${row.url}`);
    } else {
      result.failed += 1;
      taskDetail(`重试删除仍失败 ${row.url}${out.error ? `：${out.error}` : ''}`);
    }
  }
  return result;
}

export interface TrashPurgeResult {
  scanned: number;
  purged: number;
  /** 清理前发现又被内容引用，自动恢复为 active 的数量 */
  restored: number;
  /** 标记了豁免自动清理而跳过的数量 */
  skipped: number;
  failed: number;
}

/**
 * 清理超期回收站附件：purge 前再查一次引用，
 * 仍被引用（例如用户把图重新插回文章）就自动恢复，避免删掉正在使用的图。
 * 标记了「豁免自动清理」的附件直接跳过，只能手动彻底删除。
 */
export async function purgeTrashedAttachments(olderThanHours = 48): Promise<TrashPurgeResult> {
  const cutoff = new Date(Date.now() - Math.max(0, olderThanHours) * 3600_000);
  const rows = await db.attachment.findMany({
    where: { status: 'trashed', deletedAt: { lte: cutoff } },
    orderBy: { deletedAt: 'asc' },
    select: { id: true, url: true, cleanupExempt: true },
  });

  const result: TrashPurgeResult = { scanned: rows.length, purged: 0, restored: 0, skipped: 0, failed: 0 };
  for (const row of rows) {
    if (row.cleanupExempt) {
      result.skipped += 1;
      taskDetail(`跳过 ${row.url}（已标记豁免自动清理）`);
      continue;
    }
    const references = await findAttachmentReferences(row.url);
    if (references.length > 0) {
      const restored = await restoreAttachment(row.id);
      if (restored.ok) {
        result.restored += 1;
        taskDetail(`自动恢复 ${row.url}（又被 ${references.length} 处内容引用）`);
      } else {
        result.failed += 1;
        taskDetail(`恢复失败 ${row.url}${restored.error ? `：${restored.error}` : ''}`);
      }
      continue;
    }
    const out = await purgeAttachment(row.id);
    if (out.ok) {
      result.purged += 1;
      taskDetail(`永久删除 ${row.url}`);
    } else {
      result.failed += 1;
      taskDetail(`删除失败 ${row.url}${out.error ? `：${out.error}` : ''}`);
    }
  }
  return result;
}

/**
 * 找出可能是孤儿的附件：active、未豁免自动清理且上传时间早于阈值，按创建时间升序。
 * 只是候选集合，是否真的没被引用由调用方做引用检查。
 * cursor 用于分页，避免一次把历史附件全读进内存。
 */
export async function findOrphanAttachments(
  olderThanHours = 24,
  limit = 200,
  cursor?: string | null
): Promise<Attachment[]> {
  const cutoff = new Date(Date.now() - Math.max(0, olderThanHours) * 3600_000);
  return db.attachment.findMany({
    where: { status: 'active', cleanupExempt: false, createdAt: { lt: cutoff } },
    orderBy: { id: 'asc' },
    take: Math.max(1, limit),
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
}
