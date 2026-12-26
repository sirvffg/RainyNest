// lib/plugin/auth-providers.ts — 插件登录方式注册表与状态服务（宿主内部）
// 插件在 index.ts 里通过 ctx.authProviders.register(def) 声明登录方式；
// 宿主负责保存启用状态与配置字段、渲染后台配置页、登录页展示、OAuth2 state/回调与账号绑定。
// 插件不能自行签发会话、写 Identity 表或绕过宿主的人机验证 / 双重验证 / 注册策略。
import 'server-only';
import { db } from '@/lib/prisma';
import type {
  PluginAuthLoginField,
  PluginAuthProviderDef,
  PluginAuthProviderField,
  PluginAuthProviderProfile,
} from './types';

export type PluginAuthProviderGroup = 'form' | 'oauth2';

export interface RegisteredPluginAuthProvider {
  /** 全局唯一标识：plugin:<插件slug>:<方式key>，同时作为登录方式 ID 与 Identity provider 来源 */
  id: string;
  pluginSlug: string;
  pluginName: string;
  key: string;
  def: PluginAuthProviderDef;
  group: PluginAuthProviderGroup;
  loginFields: PluginAuthLoginField[];
  fields: PluginAuthProviderField[];
  /** 注册顺序（同优先级时的稳定排序） */
  order: number;
}

export interface EffectivePluginAuthProvider extends RegisteredPluginAuthProvider {
  enabled: boolean;
  priority: number;
  config: Record<string, string>;
  /** 该登录方式是否要求登录二次验证（默认开启 由后台单独控制） */
  requireTwoFactor: boolean;
  /** 必填配置字段是否齐全；未就绪时登录页不展示且后台不可启用 */
  ready: boolean;
}

export interface PublicPluginAuthProvider {
  id: string;
  slug: string;
  key: string;
  title: string;
  description: string | null;
  logo: string | null;
  group: PluginAuthProviderGroup;
  supportsBinding: boolean;
  autoCreate: boolean;
  loginFields: PluginAuthLoginField[];
}

const KEY_RE = /^[a-z][a-z0-9-]{1,29}$/;
const FIELD_KEY_RE = /^[A-Za-z0-9_.-]{1,40}$/;

const DEFAULT_FORM_LOGIN_FIELDS: PluginAuthLoginField[] = [
  { key: 'username', label: '账号', type: 'text', required: true },
  { key: 'password', label: '密码', type: 'password', required: true },
];

type Store = Map<string, RegisteredPluginAuthProvider>;

const g = globalThis as unknown as { __rnPluginAuthProviders?: Store };

function store(): Store {
  if (!g.__rnPluginAuthProviders) g.__rnPluginAuthProviders = new Map();
  return g.__rnPluginAuthProviders;
}

function storeKey(slug: string, key: string): string {
  return `${slug}:${key}`;
}

export function parsePluginAuthId(
  id: string | null | undefined
): { slug: string; key: string } | null {
  const match = /^plugin:([a-z0-9][a-z0-9-]*):([a-z][a-z0-9-]{1,29})$/.exec((id ?? '').trim());
  if (!match) return null;
  return { slug: match[1], key: match[2] };
}

export function buildPluginAuthId(slug: string, key: string): string {
  return `plugin:${slug}:${key}`;
}

/**
 * Identity.provider 值：PLUGIN_<SLUG>__<KEY>（双下划线分隔 全大写）。
 * slug 与 key 只允许小写字母 / 数字 / 短横线（不允许下划线），因此该拼接不会碰撞。
 */
export function buildPluginAuthIdentityProvider(slug: string, key: string): string {
  const normalize = (value: string) => value.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return `PLUGIN_${normalize(slug)}__${normalize(key)}`;
}

export function buildPluginAuthLoginMethod(slug: string, key: string): string {
  return buildPluginAuthId(slug, key);
}

function sanitizeFields(raw: unknown): PluginAuthProviderField[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const fields: PluginAuthProviderField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const field = item as PluginAuthProviderField;
    const key = typeof field.key === 'string' ? field.key.trim() : '';
    const label = typeof field.label === 'string' ? field.label.trim() : '';
    if (!FIELD_KEY_RE.test(key) || !label || seen.has(key)) continue;
    seen.add(key);
    const type = ['text', 'password', 'textarea', 'select', 'switch'].includes(String(field.type))
      ? (field.type as PluginAuthProviderField['type'])
      : 'text';
    const options =
      type === 'select' && Array.isArray(field.options)
        ? field.options
            .filter((opt) => opt && typeof opt.value === 'string')
            .map((opt) => ({
              value: String(opt.value),
              label: String(opt.label || opt.value).slice(0, 60),
            }))
        : undefined;
    fields.push({
      key,
      label: label.slice(0, 60),
      type,
      placeholder: typeof field.placeholder === 'string' ? field.placeholder.slice(0, 120) : undefined,
      hint: typeof field.hint === 'string' ? field.hint.slice(0, 300) : undefined,
      required: field.required === true,
      secret: field.secret === true || type === 'password',
      defaultValue: typeof field.defaultValue === 'string' ? field.defaultValue : undefined,
      options,
    });
  }
  return fields;
}

function sanitizeLoginFields(raw: unknown): PluginAuthLoginField[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const fields: PluginAuthLoginField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const field = item as PluginAuthLoginField;
    const key = typeof field.key === 'string' ? field.key.trim() : '';
    const label = typeof field.label === 'string' ? field.label.trim() : '';
    if (!FIELD_KEY_RE.test(key) || !label || seen.has(key)) continue;
    seen.add(key);
    fields.push({
      key,
      label: label.slice(0, 60),
      type: field.type === 'password' ? 'password' : 'text',
      placeholder: typeof field.placeholder === 'string' ? field.placeholder.slice(0, 120) : undefined,
      required: field.required !== false,
      defaultValue: typeof field.defaultValue === 'string' ? field.defaultValue : undefined,
    });
  }
  return fields;
}

/** 插件注册登录方式：校验声明完整性 非法定义直接抛错（交由插件加载流程记录并隔离） */
export function registerPluginAuthProvider(
  pluginSlug: string,
  pluginName: string,
  rawDef: PluginAuthProviderDef
): void {
  if (!rawDef || typeof rawDef !== 'object') {
    throw new Error('ctx.authProviders.register 需要一个登录方式声明对象');
  }
  const key = typeof rawDef.key === 'string' ? rawDef.key.trim().toLowerCase() : '';
  if (!KEY_RE.test(key)) {
    throw new Error(`登录方式 key 不合法（需小写字母开头 仅小写字母 数字 横线 长度 2-30 位）：${rawDef.key}`);
  }
  const title = typeof rawDef.title === 'string' ? rawDef.title.trim() : '';
  if (!title) throw new Error(`登录方式 ${key} 缺少显示名称 title`);
  const group: PluginAuthProviderGroup = rawDef.group === 'form' ? 'form' : 'oauth2';
  const fields = sanitizeFields(rawDef.fields);
  const loginFields =
    group === 'form'
      ? (sanitizeLoginFields(rawDef.loginFields).length > 0
          ? sanitizeLoginFields(rawDef.loginFields)
          : DEFAULT_FORM_LOGIN_FIELDS.map((item) => ({ ...item })))
      : [];
  if (group === 'oauth2') {
    if (typeof rawDef.authorize !== 'function' || typeof rawDef.exchange !== 'function') {
      throw new Error(`OAuth2 登录方式 ${key} 必须提供 authorize 与 exchange 回调`);
    }
  } else if (typeof rawDef.verify !== 'function') {
    throw new Error(`表单登录方式 ${key} 必须提供 verify 回调`);
  }
  const logo = typeof rawDef.logo === 'string' ? rawDef.logo.trim() : '';
  const def: PluginAuthProviderDef = {
    key,
    title: title.slice(0, 60),
    description: typeof rawDef.description === 'string' ? rawDef.description.trim().slice(0, 300) : undefined,
    logo: logo && (/^https?:\/\//i.test(logo) || logo.startsWith('/')) ? logo.slice(0, 500) : undefined,
    group,
    fields,
    loginFields,
    supportsBinding: rawDef.supportsBinding === true,
    autoCreate: rawDef.autoCreate === true,
    authorize: rawDef.authorize,
    exchange: rawDef.exchange,
    verify: rawDef.verify,
  };
  const id = buildPluginAuthId(pluginSlug, key);
  if (store().has(storeKey(pluginSlug, key))) {
    console.warn(`[Plugin:${pluginSlug}] 登录方式 ${key} 重复注册 已忽略`);
    return;
  }
  store().set(storeKey(pluginSlug, key), {
    id,
    pluginSlug,
    pluginName,
    key,
    def,
    group,
    loginFields,
    fields,
    order: store().size,
  });
}

export function clearPluginAuthProviders(pluginSlug: string): void {
  for (const [key, item] of store()) {
    if (item.pluginSlug === pluginSlug) store().delete(key);
  }
}

export function clearAllPluginAuthProviders(): void {
  store().clear();
}

export function listRegisteredPluginAuthProviders(): RegisteredPluginAuthProvider[] {
  return [...store().values()].sort((a, b) => a.order - b.order);
}

export function findRegisteredPluginAuthProvider(
  slug: string,
  key: string
): RegisteredPluginAuthProvider | null {
  return store().get(storeKey(slug, key)) ?? null;
}

export function findRegisteredPluginAuthProviderById(
  id: string | null | undefined
): RegisteredPluginAuthProvider | null {
  const parsed = parsePluginAuthId(id);
  if (!parsed) return null;
  return findRegisteredPluginAuthProvider(parsed.slug, parsed.key);
}

/** 字段默认配置（后台未保存时的初值） */
export function defaultPluginAuthConfig(provider: RegisteredPluginAuthProvider): Record<string, string> {
  const config: Record<string, string> = {};
  for (const field of provider.fields) {
    config[field.key] = field.type === 'switch' ? (field.defaultValue === 'true' ? 'true' : 'false') : (field.defaultValue ?? '');
  }
  return config;
}

function normalizeConfig(
  provider: RegisteredPluginAuthProvider,
  raw: Record<string, unknown>
): Record<string, string> {
  const base = defaultPluginAuthConfig(provider);
  const config: Record<string, string> = { ...base };
  for (const field of provider.fields) {
    const value = raw[field.key];
    if (field.type === 'switch') {
      config[field.key] = value === true || value === 'true' ? 'true' : 'false';
    } else if (value !== undefined && value !== null) {
      config[field.key] = String(value);
    }
  }
  return config;
}

export function isPluginAuthProviderReady(
  provider: RegisteredPluginAuthProvider,
  config: Record<string, string>
): boolean {
  return provider.fields.every((field) => {
    if (!field.required) return true;
    return String(config[field.key] ?? '').trim().length > 0;
  });
}

function parseConfigJson(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function loadStateRows() {
  try {
    return await db.pluginAuthProviderState.findMany();
  } catch {
    return [];
  }
}

/** 合并注册表与宿主保存的启用状态 / 优先级 / 配置 */
export async function listEffectivePluginAuthProviders(): Promise<EffectivePluginAuthProvider[]> {
  const rows = await loadStateRows();
  const rowMap = new Map(rows.map((row) => [storeKey(row.pluginSlug, row.key), row] as const));
  return listRegisteredPluginAuthProviders().map((provider) => {
    const row = rowMap.get(storeKey(provider.pluginSlug, provider.key));
    const config = normalizeConfig(provider, row ? parseConfigJson(row.configJson) : {});
    return {
      ...provider,
      enabled: row?.enabled === true,
      priority: row?.priority ?? 0,
      config,
      requireTwoFactor: row?.requireTwoFactor !== false,
      ready: isPluginAuthProviderReady(provider, config),
    };
  });
}

export async function getEffectivePluginAuthProvider(
  slug: string,
  key: string
): Promise<EffectivePluginAuthProvider | null> {
  const registered = findRegisteredPluginAuthProvider(slug, key);
  if (!registered) return null;
  let row: Awaited<ReturnType<typeof db.pluginAuthProviderState.findUnique>> = null;
  try {
    row = await db.pluginAuthProviderState.findUnique({
      where: { pluginSlug_key: { pluginSlug: slug, key } },
    });
  } catch {
    row = null;
  }
  const config = normalizeConfig(registered, row ? parseConfigJson(row.configJson) : {});
  return {
    ...registered,
    enabled: row?.enabled === true,
    priority: row?.priority ?? 0,
    config,
    requireTwoFactor: row?.requireTwoFactor !== false,
    ready: isPluginAuthProviderReady(registered, config),
  };
}

/** 对外公开的登录方式（登录页用）：仅启用且必填配置齐全 不包含任何配置值 */
export async function listPublicPluginAuthProviders(): Promise<PublicPluginAuthProvider[]> {
  const list = await listEffectivePluginAuthProviders();
  return list
    .filter((item) => item.enabled && item.ready)
    .sort((a, b) => a.priority - b.priority || a.order - b.order)
    .map((item) => ({
      id: item.id,
      slug: item.pluginSlug,
      key: item.key,
      title: item.def.title,
      description: item.def.description ?? null,
      logo: item.def.logo ?? null,
      group: item.group,
      supportsBinding: item.def.supportsBinding === true,
      autoCreate: item.def.autoCreate === true,
      loginFields: item.loginFields,
    }));
}

/**
 * 后台保存字段配置：密钥字段留空保留旧值；只接受声明过的字段。
 * 返回保存后的完整有效配置（含旧密钥），不直接返回给前端（由上层脱敏）。
 */
export async function savePluginAuthProviderConfig(
  provider: EffectivePluginAuthProvider,
  incoming: Record<string, unknown>
): Promise<{ error?: string; config?: Record<string, string> }> {
  const next: Record<string, string> = { ...provider.config };
  for (const field of provider.fields) {
    if (!(field.key in incoming)) continue;
    const raw = incoming[field.key];
    if (field.type === 'switch') {
      next[field.key] = raw === true || raw === 'true' ? 'true' : 'false';
      continue;
    }
    if (field.type === 'select') {
      if (raw === null || raw === undefined) {
        next[field.key] = '';
        continue;
      }
      const value = String(raw).trim();
      if (field.options && value && !field.options.some((opt) => opt.value === value)) {
        return { error: `字段 ${field.label} 的值不在可选范围内` };
      }
      next[field.key] = value;
      continue;
    }
    const value = raw === null || raw === undefined ? '' : String(raw);
    if (field.secret) {
      // 密钥留空 = 保留原值
      if (value.trim()) next[field.key] = value.trim();
    } else {
      next[field.key] = field.type === 'textarea' ? value : value.trim();
    }
  }
  return { config: next };
}

/** 保存配置与启用状态（启用前校验必填字段） */
export async function updatePluginAuthProviderState(
  provider: EffectivePluginAuthProvider,
  patch: {
    config?: Record<string, string>;
    enabled?: boolean;
    priority?: number;
    requireTwoFactor?: boolean;
  }
): Promise<{ error?: string; provider?: EffectivePluginAuthProvider }> {
  const nextConfig = patch.config ?? provider.config;
  const ready = isPluginAuthProviderReady(provider, nextConfig);
  const nextEnabled = patch.enabled ?? provider.enabled;
  if (nextEnabled && !ready) {
    return { error: '请先填写所有必填配置 再启用该登录方式' };
  }
  const priority = patch.priority ?? provider.priority;
  const requireTwoFactor = patch.requireTwoFactor ?? provider.requireTwoFactor;
  try {
    await db.pluginAuthProviderState.upsert({
      where: { pluginSlug_key: { pluginSlug: provider.pluginSlug, key: provider.key } },
      create: {
        pluginSlug: provider.pluginSlug,
        key: provider.key,
        enabled: nextEnabled,
        priority,
        requireTwoFactor,
        configJson: JSON.stringify(nextConfig),
      },
      update: {
        enabled: nextEnabled,
        priority,
        requireTwoFactor,
        configJson: JSON.stringify(nextConfig),
      },
    });
  } catch (err) {
    return { error: err instanceof Error ? err.message : '保存失败' };
  }
  return {
    provider: {
      ...provider,
      config: nextConfig,
      enabled: nextEnabled,
      priority,
      requireTwoFactor,
      ready,
    },
  };
}

/** 后台接口用：字段值脱敏（密钥字段只返回是否已设置） */
export function maskPluginAuthProviderConfig(
  provider: EffectivePluginAuthProvider
): { values: Record<string, string>; hasSecret: Record<string, boolean> } {
  const values: Record<string, string> = {};
  const hasSecret: Record<string, boolean> = {};
  for (const field of provider.fields) {
    if (field.secret) {
      hasSecret[field.key] = Boolean(provider.config[field.key]);
      values[field.key] = '';
    } else if (field.type === 'switch') {
      values[field.key] = provider.config[field.key] === 'true' ? 'true' : 'false';
    } else {
      values[field.key] = provider.config[field.key] ?? '';
    }
  }
  return { values, hasSecret };
}

/** 卸载插件且不保留数据时清理宿主侧登录方式状态 */
export async function deletePluginAuthProviderStates(pluginSlug: string): Promise<void> {
  try {
    await db.pluginAuthProviderState.deleteMany({ where: { pluginSlug } });
  } catch {
    /* 删除失败不影响卸载 */
  }
}

const PROFILE_AVATAR_KEYS = [
  'image',
  'avatar',
  'avatar_url',
  'avatarUrl',
  'headimgurl',
  'avatar_large',
  'profile_image_url',
  'figureurl_qq_2',
  'portrait',
  'picture',
];
const PROFILE_NAME_KEYS = [
  'name',
  'nickname',
  'displayName',
  'display_name',
  'screen_name',
  'login',
  'username',
  'preferred_username',
];
const PROFILE_EMAIL_KEYS = ['email', 'mail', 'emailAddress'];

/** 归一化插件返回的用户资料：补齐 id/name/email/image 并限制长度 */
export function normalizePluginAuthProfile(
  raw: PluginAuthProviderProfile | null | undefined
): PluginAuthProviderProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id).trim() : '';
  if (!id || id.length > 300) return null;
  const source =
    raw.raw && typeof raw.raw === 'object' && !Array.isArray(raw.raw)
      ? (raw.raw as Record<string, unknown>)
      : {};
  const rawRecord = raw as unknown as Record<string, unknown>;
  const pick = (keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = rawRecord[key] ?? source[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number' && key !== 'image') return String(value);
    }
    return undefined;
  };
  const rawString = (keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = rawRecord[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
  };
  const name = rawString(['name']) ?? pick(PROFILE_NAME_KEYS);
  const email = rawString(['email']) ?? pick(PROFILE_EMAIL_KEYS);
  const image = rawString(['image']) ?? pick(PROFILE_AVATAR_KEYS);
  const unionId = rawString(['unionId']) ?? pick(['unionId', 'unionid', 'union_id', 'openid']);
  const profile: PluginAuthProviderProfile = { id };
  if (name) profile.name = name.slice(0, 200);
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) profile.email = email.toLowerCase().slice(0, 200);
  if (image && (/^https?:\/\//i.test(image) || image.startsWith('/'))) profile.image = image.slice(0, 1000);
  if (unionId) profile.unionId = unionId.slice(0, 200);
  if (Object.keys(source).length > 0) profile.raw = source;
  return profile;
}
