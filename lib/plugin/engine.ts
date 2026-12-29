// lib/plugin/engine.ts — 插件加载与扩展点执行引擎
// 扫描 scripts/plugins（安装态扩展：plugin.json + 已 bundle 的 index.js）→ 加载 → 按扩展点分组 → 执行
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../prisma';
import { analytics } from '../analytics';
import { getSiteSetting } from '../site';
import { getPluginDb } from '../plugin-db';
import { listTasks, registerTask, unregisterTasksBySource, type RegisterTaskOptions } from '../scheduler';
import { taskDetail } from '../scheduler/log';
import { ensurePluginConfigFile, getPluginConfigStore, getPluginJsonStore } from './json-store';
import { createPluginEmojiApi } from './emoji-api';
import { createPluginIpApi } from './ip-api';
import { createPluginUploadApi } from './upload-api';
import { registerPluginPageWidget, unregisterPluginPageWidgets } from '../widgets/page-widgets';
import {
  registerPluginCaptchaScene,
  clearPluginCaptchaScenes,
  clearAllPluginCaptchaScenes,
} from '../captcha/scene-store';
import {
  registerPluginAttachmentScene,
  clearPluginAttachmentScenes,
  clearAllPluginAttachmentScenes,
  listPluginAttachmentScenes,
  parseAttachmentScene,
} from './attachment-scenes';
import {
  registerPluginAuthProvider,
  clearPluginAuthProviders,
  clearAllPluginAuthProviders,
} from './auth-providers';
import {
  registerPluginMailTemplate,
  clearPluginMailTemplates,
  clearAllPluginMailTemplates,
} from '../notify/plugin-templates';
import { issueCaptcha, verifyCaptcha } from '../captcha';
import { importPluginPermissions, importRoleTemplates } from './role-templates';
import { getCoreVersion, satisfiesCoreVersion } from './semver';
import type {
  ExtensionHandlers,
  LoadedPlugin,
  PluginContext,
  PluginLogger,
} from './types';

// 安装目录（内置预装与后台上传共用）：plugin.json 与 index.js 同目录
const PLUGINS_DIR = path.join(process.cwd(), 'scripts', 'plugins');

// ⭐ process.getBuiltinModule 运行时取模块，绕过 Turbopack 对 createRequire(计算路径) 的静态分析告警
const nodeRequire = process.getBuiltinModule('node:module').createRequire(
  path.join(process.cwd(), 'package.json')
);

const g = globalThis as unknown as {
  __rnPlugins?: LoadedPlugin[] | null;
  __rnPluginBooting?: Promise<void> | null;
  __rnPluginSlugs?: string[] | null;
};

function createPluginLogger(slug: string): PluginLogger {
  const p = `[Plugin:${slug}]`;
  return {
    info: (...args) => console.log(p, ...args),
    warn: (...args) => console.warn(p, ...args),
    error: (...args) => console.error(p, ...args),
  };
}

// 事件总线（进程内）：插件通过 ctx.events.on/once/off 订阅，宿主与插件通过 emitEvent 发布
// 每条监听记录来源插件 slug，插件卸载/重载时自动清理其全部监听
interface EventListenerEntry {
  name: string;
  fn: (data: unknown) => void;
  once: boolean;
  pluginSlug: string | null;
}
const eventListeners: EventListenerEntry[] = [];

function removeEventListenerEntry(entry: EventListenerEntry) {
  const i = eventListeners.indexOf(entry);
  if (i >= 0) eventListeners.splice(i, 1);
}

function removePluginEventListeners(pluginSlug: string) {
  for (let i = eventListeners.length - 1; i >= 0; i--) {
    if (eventListeners[i].pluginSlug === pluginSlug) eventListeners.splice(i, 1);
  }
}

function emitEvent(name: string, data: unknown) {
  // 快照遍历：handler 内的 on/off 不影响本轮派发
  for (const entry of [...eventListeners]) {
    if (entry.name !== name) continue;
    if (entry.once) removeEventListenerEntry(entry);
    try {
      const out = entry.fn(data) as unknown;
      // 异步 handler：拒绝只记日志，不影响其他监听
      if (out instanceof Promise) {
        out.catch((err) => console.error(`[Plugin:events] async handler failed for "${name}":`, err));
      }
    } catch (err) {
      console.error(`[Plugin:events] handler failed for "${name}":`, err);
    }
  }
}

// 为单个插件生成事件订阅 API（off/清理都限定在该插件名下）
function createPluginEventApi(pluginSlug: string): import('./types').PluginContext['events'] {
  const subscribe = (name: string, fn: (data: unknown) => void, once: boolean) => {
    const entry: EventListenerEntry = { name, fn, once, pluginSlug };
    eventListeners.push(entry);
    return () => removeEventListenerEntry(entry);
  };
  return {
    on: (name, fn) => subscribe(name, fn, false),
    once: (name, fn) => subscribe(name, fn, true),
    off: (name, fn) => {
      for (let i = eventListeners.length - 1; i >= 0; i--) {
        const e = eventListeners[i];
        if (e.name === name && e.pluginSlug === pluginSlug && (!fn || e.fn === fn)) {
          eventListeners.splice(i, 1);
        }
      }
    },
  };
}

// 懒加载插件库：只有插件真正访问 ctx.pluginDb 时才打开 SQLite 文件
// （避免给不用数据库的插件创建一堆空的 .db 占位文件）
function lazyPluginDb(slug: string): unknown {
  let real: ReturnType<typeof getPluginDb> | null = null;
  return new Proxy({}, {
    get(_target, prop) {
      if (!real) real = getPluginDb(slug);
      const value = Reflect.get(real as object, prop);
      return typeof value === 'function' ? value.bind(real) : value;
    },
  });
}

// 为单个插件生成定时任务 API（注册来源固定为 plugin:<slug>，重载时按来源清理）
function createPluginScheduler(pluginSlug: string): import('./types').PluginContext['scheduler'] {
  const source = `plugin:${pluginSlug}`;
  const api = {
    register: (options: RegisterTaskOptions) => registerTask({ ...options, source }),
    list: () => listTasks(),
    // 任务执行中追加一条明细：写进该插件任务当天的日志（不在任务执行里调用时无副作用）
    log: (line: string) => taskDetail(line),
  };
  return api as import('./types').PluginContext['scheduler'];
}

// 扫描 + 加载所有插件
// 状态机：idle（__rnPlugins 为 null）→ loading（__rnPluginBooting）→ loaded（__rnPlugins 已就绪）
// 已加载后重复调用直接返回（幂等）；resetPluginCache / reloadPlugin 回到 idle 触发重新扫描
export async function bootPlugins(): Promise<void> {
  if (g.__rnPlugins) return;                      // loaded：已完成初始化，不重复扫描
  if (g.__rnPluginBooting) return g.__rnPluginBooting; // loading：并发调用等待同一个 Promise
  const booting = (async () => {
    const plugins: LoadedPlugin[] = [];

    if (fs.existsSync(PLUGINS_DIR)) {
      const dirs = fs.readdirSync(PLUGINS_DIR).filter((d) => {
        // 跳过安装器备份/待删目录
        if (/(\.bak-\d+|\.deleted-\d+)$/.test(d)) return false;
        return fs.statSync(path.join(PLUGINS_DIR, d)).isDirectory();
      });

      for (const dir of dirs) {
        const jsonPath = path.join(PLUGINS_DIR, dir, 'plugin.json');
        if (!fs.existsSync(jsonPath)) continue;

        let meta: import('./types').PluginMeta;
        try {
          meta = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
        } catch (err) {
          console.error(`[Plugin] ${dir}: plugin.json 解析失败`, err);
          continue;
        }

        let dbEntry = null;
        try {
          dbEntry = await db.plugin.findUnique({ where: { slug: dir } });
        } catch { /* DB 未就绪 */ }
        if (dbEntry && !dbEntry.isActive) continue; // 数据库禁用的跳过

        // 核心版本兼容性：manifest 的 requiresCore 不满足时跳过该插件
        if (meta.requiresCore) {
          const coreVersion = getCoreVersion();
          if (!satisfiesCoreVersion(coreVersion, meta.requiresCore)) {
            console.warn(
              `[Plugin] ${meta.name || dir}(${dir}) 已跳过：要求核心版本 ${meta.requiresCore}，当前核心版本 ${coreVersion}`
            );
            continue;
          }
        }

        try {
          const entryFile = (meta.entry || 'index.ts').replace(/\.tsx?$/, '.js');
          const entryPath = path.join(PLUGINS_DIR, dir, entryFile);
          if (!fs.existsSync(entryPath)) {
            console.error(`[Plugin] ${dir}: 入口产物不存在（${entryFile}），请用 @rainynest/ext 重新安装`);
            continue;
          }

          const mod = nodeRequire(entryPath);
          // 配置数据：db/plugins-json/<slug>.config.json（首次启动用包内默认 config.json 初始化）
          const pluginDir = path.join(PLUGINS_DIR, dir);
          await ensurePluginConfigFile(dir, pluginDir);
          const pluginConfig = await getPluginConfigStore(dir).get();
          const ctx = {
            // 宿主生成客户端/站点设置与 SPI 结构化类型对齐（经 unknown 转换）
            db: db as unknown as PluginContext['db'],
            analytics: analytics as unknown as PluginContext['analytics'],
            pluginDb: lazyPluginDb(dir) as unknown as PluginContext['pluginDb'],
            pluginJson: getPluginJsonStore(dir),
            slug: dir,
            version: meta.version,
            config: pluginConfig,
            site: (await getSiteSetting()) as unknown as PluginContext['site'],
            env: process.env,
            logger: createPluginLogger(dir),
            emitEvent,
            events: createPluginEventApi(dir),
            scheduler: createPluginScheduler(dir),
            emojis: createPluginEmojiApi(),
            ip: createPluginIpApi(),
            // 人机验证：登记场景 + 直接调用签发/校验（与站点设置共用同一套配置）
            captcha: {
              registerScene: (meta: { id: string; label: string; description?: string }) =>
                registerPluginCaptchaScene({ ...meta, pluginSlug: dir }),
              issue: (scene: string) => issueCaptcha(scene),
              verify: (options: Parameters<typeof verifyCaptcha>[0]) => verifyCaptcha(options),
            },
            // 页面小组件：注册 <rn-*> 标签，可在自定义 HTML 页面与主题模板里使用
            pageWidgets: {
              register: (def: Parameters<typeof registerPluginPageWidget>[1]) =>
                registerPluginPageWidget(dir, def),
            },
            // 附件上传场景：插件主动登记后才会出现在「设置 → 附件 → 存储 → 插件页面上传」
            attachmentScenes: createAttachmentScenesApi(dir, meta.name || dir),
            // 登录方式：插件声明后出现在「后台 → 身份认证」与登录页 启用/配置/会话/绑定由宿主统一处理
            authProviders: {
              register: (def: Parameters<typeof registerPluginAuthProvider>[2]) =>
                registerPluginAuthProvider(dir, meta.name || dir, def),
            },
            // 服务端统一上传：与 /api/upload 同一条校验 / 存储 / 落库链路
            upload: createPluginUploadApi(),
            // 通知：登记自定义邮件模板（后台通知记录里可编辑）+ 走统一接口发送
            notify: {
              registerTemplate: (meta: {
                scene: string;
                label: string;
                subject: string;
                html: string;
                vars?: Record<string, string>;
              }) => registerPluginMailTemplate({ vars: {}, ...meta, pluginSlug: dir }),
              send: async (options: {
                scene: string;
                vars?: Record<string, string>;
                email?: string | null;
                phone?: string | null;
              }) => (await import('../notify')).sendPluginNotice(options),
            },
          } as unknown as PluginContext;

          const handlers: ExtensionHandlers =
            typeof mod.default === 'function' ? mod.default(ctx) : {};

          // 强制注册校验：声明了存储提供者或上传页面但未注册场景的插件直接拒绝加载
          assertAttachmentSceneRegistration(dir, meta.name || dir, handlers);

          plugins.push({ slug: dir, meta, handlers, enabled: true, config: ctx.config });
        } catch (err) {
          clearPluginAttachmentScenes(dir);
          clearPluginAuthProviders(dir);
          console.error(`[Plugin] Failed to load ${dir}:`, err);
        }
      }
    }

    g.__rnPlugins = plugins;
    g.__rnPluginSlugs = plugins.map((p) => p.slug);

    // 导入插件声明的权限点与角色模板（失败只记日志，不影响插件加载）
    try {
      await importPluginPermissions(plugins);
    } catch (err) {
      console.error('[Plugin] permissions 导入失败:', err);
    }
    try {
      await importRoleTemplates(plugins);
    } catch (err) {
      console.error('[Plugin] roleTemplates 导入失败:', err);
    }

    // 执行 onMount
    for (const p of plugins) {
      if (p.handlers.onMount) {
        try {
          const mountCtx = {
            db: db as unknown as PluginContext['db'],
            analytics: analytics as unknown as PluginContext['analytics'],
            pluginDb: lazyPluginDb(p.slug) as unknown as PluginContext['pluginDb'],
            pluginJson: getPluginJsonStore(p.slug),
            site: (await getSiteSetting()) as unknown as PluginContext['site'],
            slug: p.slug,
            version: p.meta.version,
            config: p.config,
            env: process.env,
            logger: createPluginLogger(p.slug),
            emitEvent,
            events: createPluginEventApi(p.slug),
            scheduler: createPluginScheduler(p.slug),
            emojis: createPluginEmojiApi(),
            ip: createPluginIpApi(),
            captcha: {
              registerScene: (meta: { id: string; label: string; description?: string }) =>
                registerPluginCaptchaScene({ ...meta, pluginSlug: p.slug }),
              issue: (scene: string) => issueCaptcha(scene),
              verify: (options: Parameters<typeof verifyCaptcha>[0]) => verifyCaptcha(options),
            },
            pageWidgets: {
              register: (def: Parameters<typeof registerPluginPageWidget>[1]) =>
                registerPluginPageWidget(p.slug, def),
            },
            attachmentScenes: createAttachmentScenesApi(p.slug, p.meta.name || p.slug),
            authProviders: {
              register: (def: Parameters<typeof registerPluginAuthProvider>[2]) =>
                registerPluginAuthProvider(p.slug, p.meta.name || p.slug, def),
            },
            upload: createPluginUploadApi(),
            notify: {
              registerTemplate: (meta: {
                scene: string;
                label: string;
                subject: string;
                html: string;
                vars?: Record<string, string>;
              }) => registerPluginMailTemplate({ vars: {}, ...meta, pluginSlug: p.slug }),
              send: async (options: {
                scene: string;
                vars?: Record<string, string>;
                email?: string | null;
                phone?: string | null;
              }) => (await import('../notify')).sendPluginNotice(options),
            },
          } as unknown as PluginContext;
          await p.handlers.onMount(mountCtx);
        } catch (err) {
          console.error(`[Plugin] ${p.slug} onMount failed:`, err);
        }
      }
    }

      if (plugins.length > 0) {
        console.log(`[Plugin] ✓ Loaded ${plugins.length} plugin(s): ${plugins.map((p) => p.slug).join(', ')}`);
      }
  })();

  // finally 只清 loading 标记；loaded 状态由 g.__rnPlugins 是否就绪决定（加载失败保持 idle 可重试）
  g.__rnPluginBooting = booting;
  return booting.finally(() => {
    g.__rnPluginBooting = null;
  });
}

// 开发模式热重载：重置扩展注册表（回到 idle，下次访问扩展点时重新扫描）
export function resetPluginCache() {
  g.__rnPlugins = null;
  clearAllPluginCaptchaScenes();
  clearAllPluginAttachmentScenes();
  clearAllPluginAuthProviders();
  clearAllPluginMailTemplates();
  for (const slug of [...g.__rnPluginSlugs ?? []]) unregisterPluginPageWidgets(slug);
  g.__rnPluginSlugs = null;
}

// 单插件热重载：清除该插件 require 缓存 + 清理其事件监听 + 重置注册表
// 注意：这是「重新扫描全部插件」的单插件入口；宿主整体重载用 reloadAllPlugins()
export function reloadPlugin(slug: string) {
  const dir = path.join(PLUGINS_DIR, slug);
  for (const key of Object.keys(nodeRequire.cache)) {
    if (key === dir || key.startsWith(dir + path.sep)) delete nodeRequire.cache[key];
  }
  removePluginEventListeners(slug);
  unregisterTasksBySource(`plugin:${slug}`);
  clearPluginCaptchaScenes(slug);
  clearPluginAttachmentScenes(slug);
  clearPluginAuthProviders(slug);
  clearPluginMailTemplates(slug);
  unregisterPluginPageWidgets(slug);
  resetPluginCache();
}

// 全量重载：清理所有事件监听 + 插件注册的定时任务 + 重置注册表（重新扫描全部插件）
export function reloadAllPlugins() {
  eventListeners.length = 0;
  for (const task of listTasks()) {
    if (task.source.startsWith('plugin:')) unregisterTasksBySource(task.source);
  }
  resetPluginCache();
}

// 函数类扩展点 key（searchProvider 等对象型扩展点单独处理）
type FnExtensionKeys = {
  [K in keyof ExtensionHandlers]-?: NonNullable<ExtensionHandlers[K]> extends (...args: any[]) => any
    ? K
    : never;
}[keyof ExtensionHandlers];

// ⭐ 核心：执行某个扩展点（所有实现该扩展点的插件依次跑一遍）
export async function fireExtensionPoint<K extends FnExtensionKeys>(
  point: K,
  ...args: Parameters<NonNullable<ExtensionHandlers[K]>>
): Promise<ReturnType<NonNullable<ExtensionHandlers[K]>>[]> {
  if (!g.__rnPlugins) await bootPlugins();

  const results: unknown[] = [];
  for (const plugin of g.__rnPlugins || []) {
    const handler = plugin.handlers[point] as unknown;
    if (typeof handler === 'function') {
      try {
        const result = await (handler as (...a: unknown[]) => unknown)(...args);
        if (result !== undefined) results.push(result);
      } catch (err) {
        console.error(`[Plugin] ${plugin.slug} ${String(point)} failed:`, err);
      }
    }
  }
  return results as ReturnType<NonNullable<ExtensionHandlers[K]>>[];
}

// 收集某个扩展点的第一个有效返回值（覆盖类扩展点）
export async function firstWins<K extends FnExtensionKeys>(
  point: K,
  ...args: Parameters<NonNullable<ExtensionHandlers[K]>>
): Promise<ReturnType<NonNullable<ExtensionHandlers[K]>> | null> {
  const results = await fireExtensionPoint(point, ...args);
  return (results[0] ?? null) as ReturnType<NonNullable<ExtensionHandlers[K]>> | null;
}

// 对象型扩展点：搜索提供者（第一个启用 searchProvider 的插件生效）
export async function getPluginSearchProvider(): Promise<import('./types').SearchProvider | null> {
  if (!g.__rnPlugins) await bootPlugins();
  for (const plugin of g.__rnPlugins || []) {
    if (plugin.handlers.searchProvider) return plugin.handlers.searchProvider;
  }
  return null;
}

// 对象型扩展点：侧栏 widget（收集所有插件，按 order 排序）
export async function getPluginSidebarWidgets(): Promise<import('./types').SidebarWidgetDef[]> {
  if (!g.__rnPlugins) await bootPlugins();
  const widgets: import('./types').SidebarWidgetDef[] = [];
  for (const plugin of g.__rnPlugins || []) {
    if (typeof plugin.handlers.injectSidebarWidget !== 'function') continue;
    try {
      widgets.push(...plugin.handlers.injectSidebarWidget());
    } catch (err) {
      console.error(`[Plugin] ${plugin.slug} injectSidebarWidget failed:`, err);
    }
  }
  return widgets.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

// 对象型扩展点：插件自定义前台路由（customFrontendRoutes）
export async function getPluginFrontendRoutes(): Promise<
  (import('./types').FrontendRouteDef & { pluginSlug: string })[]
> {
  if (!g.__rnPlugins) await bootPlugins();
  const routes: (import('./types').FrontendRouteDef & { pluginSlug: string })[] = [];
  for (const plugin of g.__rnPlugins || []) {
    if (!plugin.handlers.customFrontendRoutes?.length) continue;
    for (const route of plugin.handlers.customFrontendRoutes) {
      routes.push({ ...route, pluginSlug: plugin.slug });
    }
  }
  return routes;
}

// 获取已加载插件列表（只读）
export function getLoadedPlugins(): LoadedPlugin[] {
  return g.__rnPlugins || [];
}

// ═══════════════ 新增 SPI 收集器 ═══════════════

export type ResolvedApiMiddleware = import('./types').ApiMiddlewareDef & {
  pluginSlug: string;
};

// 收集所有插件的 API 过滤器
export async function getApiMiddlewares(): Promise<ResolvedApiMiddleware[]> {
  if (!g.__rnPlugins) await bootPlugins();
  const list: ResolvedApiMiddleware[] = [];
  for (const plugin of g.__rnPlugins || []) {
    for (const def of plugin.handlers.apiMiddleware ?? []) {
      list.push({ ...def, pluginSlug: plugin.slug });
    }
  }
  return list;
}

// 执行 API 过滤器链；返回 Response 表示拦截，返回 null 表示放行
// 失败语义：普通中间件抛错/超时 → 记录日志继续链；critical 中间件失败 → 503 默认拒绝
export async function runApiMiddlewares(req: Request): Promise<Response | null> {
  let middlewares: ResolvedApiMiddleware[] = [];
  try {
    middlewares = await getApiMiddlewares();
  } catch (err) {
    // 引擎级失败（插件加载异常）：无法判断是否存在 critical 中间件，记录日志后放行
    console.error('[Plugin] apiMiddlewares 加载失败，跳过中间件链:', err);
    return null;
  }
  if (middlewares.length === 0) return null;

  const url = new URL(req.url);
  const matched = middlewares.filter((m) => {
    if (m.path && !url.pathname.startsWith(m.path)) return false;
    if (m.methods?.length && !m.methods.includes(req.method as never)) return false;
    return true;
  });
  if (matched.length === 0) return null;

  const criticalFailed = (): Response =>
    new Response(JSON.stringify({ error: '插件安全策略中间件执行失败，请求被拒绝' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });

  let index = 0;
  const next = async (): Promise<Response> => {
    if (index >= matched.length) return new Response(null, { status: 204 });
    const mw = matched[index++];

    // 严格单次 next()：重复调用抛错；handler 调用了 next() 但丢弃返回值时复用链上结果
    let nextCalled = false;
    let chainResult: Promise<Response> | null = null;
    const nextOnce = async (): Promise<Response> => {
      if (nextCalled) throw new Error(`[Plugin] ${mw.pluginSlug} apiMiddleware 多次调用 next()`);
      nextCalled = true;
      chainResult = next();
      return chainResult;
    };

    // 超时保护：def.timeout 可覆盖，默认 10s
    const timeoutMs = mw.timeout ?? 10_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`[Plugin] ${mw.pluginSlug} apiMiddleware 超时(${timeoutMs}ms)`)), timeoutMs);
    });

    try {
      const out = await Promise.race([
        Promise.resolve(mw.handler(req, nextOnce)),
        timeoutPromise,
      ]);
      if (out instanceof Response) return out;
      if (chainResult) return await chainResult; // handler 调了 next() 但返回 void
      return await nextOnce();                    // handler 什么都没做 → 继续链
    } catch (err) {
      console.error(`[Plugin] ${mw.pluginSlug} apiMiddleware${mw.critical ? '(critical)' : ''} failed:`, err);
      if (mw.critical) return criticalFailed();   // 安全策略中间件：默认拒绝
      if (chainResult) return await chainResult;  // 普通中间件：继续已启动的链
      return await nextOnce();
    } finally {
      clearTimeout(timer);
    }
  };

  const result = await next();
  // 204 是链尾占位，视为放行
  return result.status === 204 ? null : result;
}

/** 插件存储提供者配置表单字段：与内置驱动字段同构 */
export interface PluginStorageField {
  key: string;
  label: string;
  type?: 'text' | 'password' | 'select' | 'multiselect' | 'number';
  placeholder?: string;
  help?: string;
  required?: boolean;
  /** 密钥字段：接口只返回空字符串，编辑时留空表示保留原值 */
  secret?: boolean;
  options?: { value: string; label: string }[];
  defaultValue?: string;
}

/** 传给插件提供者的上下文：当前存储库的配置（由管理员在后台填写） */
export interface PluginStorageContext {
  config: Record<string, string>;
  policyId?: string | null;
}

/** 插件注册附件场景的 API：校验格式与 slug 归属后写入注册表 */
function createAttachmentScenesApi(pluginSlug: string, pluginName: string) {
  return {
    register: (input: { scene: string; label: string; description?: string; href?: string }) => {
      const scene = typeof input?.scene === 'string' ? input.scene.trim() : '';
      const parsed = parseAttachmentScene(scene);
      if (!parsed) {
        throw new Error('附件场景 scene 必须形如 plugin:admin|uc|frontend:<slug>:<path>');
      }
      if (parsed.slug !== pluginSlug) {
        throw new Error(`附件场景必须使用当前插件 slug（${pluginSlug}）：${scene}`);
      }
      const label = typeof input?.label === 'string' && input.label.trim() ? input.label.trim() : scene;
      registerPluginAttachmentScene({
        scene,
        label,
        description: typeof input?.description === 'string' ? input.description : undefined,
        href:
          typeof input?.href === 'string' && input.href.trim() ? input.href.trim() : undefined,
        pluginSlug,
        pluginName,
        kind: parsed.kind,
        path: parsed.path,
      });
    },
  };
}

/** 展开路由数组（含后台嵌套折叠项 children） */
function flatRoutes(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  const list: Record<string, unknown>[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const route = item as Record<string, unknown>;
    list.push(route);
    if (Array.isArray(route.children)) list.push(...flatRoutes(route.children));
  }
  return list;
}

/** 强制注册校验：插件只要有存储提供者或声明了上传页面，就必须注册至少一个附件场景 */
function assertAttachmentSceneRegistration(
  pluginSlug: string,
  pluginName: string,
  handlers: ExtensionHandlers
): void {
  const record = handlers as unknown as Record<string, unknown>;
  const hasStorage =
    Boolean(record.attachmentStorage) ||
    (Array.isArray(record.attachmentStorages) && record.attachmentStorages.length > 0);
  const hasUploadPages = ['customAdminRoutes', 'customUcRoutes', 'customFrontendRoutes'].some(
    (key) => flatRoutes(record[key]).some((route) => route.upload === true)
  );
  if (!hasStorage && !hasUploadPages) return;
  const registered = listPluginAttachmentScenes().some((meta) => meta.pluginSlug === pluginSlug);
  if (!registered) {
    throw new Error(
      `插件「${pluginName || pluginSlug}」声明了存储提供者或上传页面，但未在 ctx.attachmentScenes.register 注册附件场景`
    );
  }
}

/** 插件提供的附件存储提供者（带来源插件 slug，便于日志与冷却定位） */
export interface PluginAttachmentStorage {
  name: string;
  /** 展示名称（缺省用 name） */
  label?: string;
  description?: string;
  /** 配置字段声明：后台新建 / 编辑该类型存储库时按字段渲染表单并保存到策略 config */
  fields?: PluginStorageField[];
  upload: (
    input: import('@/lib/upload/providers/types').AttachmentUploadInput,
    context?: PluginStorageContext
  ) => Promise<
    import('@/lib/upload/providers/types').AttachmentStorageResult & {
      id?: string;
      name?: string;
      size?: number;
      meta?: Record<string, unknown>;
    }
  >;
  delete?: (urlOrId: string, context?: PluginStorageContext) => Promise<boolean>;
  /** 可选配置校验：返回错误文案，通过返回 null */
  validate?: (config: Record<string, string>) => string | null;
  pluginSlug: string;
}

/** 把插件手写的单个 provider 对象归一化成宿主内部结构 */
function normalizePluginProvider(
  raw: unknown,
  pluginSlug: string
): PluginAttachmentStorage | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  if (!name || typeof record.upload !== 'function') return null;
  const label = typeof record.label === 'string' && record.label.trim() ? record.label.trim() : undefined;
  const description = typeof record.description === 'string' ? record.description : undefined;
  const fields = Array.isArray(record.fields)
    ? (record.fields as PluginStorageField[]).filter(
        (field) =>
          field && typeof field.key === 'string' && field.key.trim() && typeof field.label === 'string'
      )
    : undefined;
  return {
    name,
    label,
    description,
    fields: fields && fields.length > 0 ? fields : undefined,
    upload: record.upload as PluginAttachmentStorage['upload'],
    delete: typeof record.delete === 'function' ? (record.delete as PluginAttachmentStorage['delete']) : undefined,
    validate: typeof record.validate === 'function' ? (record.validate as PluginAttachmentStorage['validate']) : undefined,
    pluginSlug,
  };
}

/**
 * 附件存储提供者列表：按插件加载顺序返回全部提供者。
 * 支持两种声明：attachmentStorage（单个，兼容旧写法）与 attachmentStorages（多个存储库类型）。
 * 上传只用目标策略对应的提供者（不再自动换下一个），删除时按记录里的 storage 名称回查。
 */
export async function getAttachmentStorageProviders(): Promise<PluginAttachmentStorage[]> {
  if (!g.__rnPlugins) await bootPlugins();
  const providers: PluginAttachmentStorage[] = [];
  const seen = new Set<string>();
  for (const plugin of g.__rnPlugins || []) {
    const handlers = plugin.handlers as unknown as {
      attachmentStorage?: unknown;
      attachmentStorages?: unknown;
    };
    const rawList: unknown[] = [];
    if (handlers.attachmentStorage) rawList.push(handlers.attachmentStorage);
    if (Array.isArray(handlers.attachmentStorages)) rawList.push(...handlers.attachmentStorages);
    for (const raw of rawList) {
      const provider = normalizePluginProvider(raw, plugin.slug);
      if (!provider) continue;
      const key = `${plugin.slug}:${provider.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      providers.push(provider);
    }
  }
  return providers;
}

// 附件存储提供者（第一个提供的插件生效）
// 上传链路请用 getAttachmentStorageProviders 做多提供者兜底，这里保留给只需要「当前主存储」的场景
export async function getAttachmentStorageProvider(): Promise<PluginAttachmentStorage | null> {
  const providers = await getAttachmentStorageProviders();
  return providers[0] ?? null;
}

// 通知器提供者（第一个提供的插件生效；未提供则回退内置 SMTP）
export async function getPluginNotifier(): Promise<
  (import('./types').PluginNotifier & { pluginSlug: string }) | null
> {
  if (!g.__rnPlugins) await bootPlugins();
  for (const plugin of g.__rnPlugins || []) {
    if (plugin.handlers.notifier) {
      return { ...plugin.handlers.notifier, pluginSlug: plugin.slug };
    }
  }
  return null;
}

// 插件声明的可覆盖模板清单
export async function getProvidedTemplates(): Promise<
  { pluginSlug: string; name: string }[]
> {
  if (!g.__rnPlugins) await bootPlugins();
  const list: { pluginSlug: string; name: string }[] = [];
  for (const plugin of g.__rnPlugins || []) {
    for (const name of plugin.handlers.providesTemplates ?? []) {
      list.push({ pluginSlug: plugin.slug, name });
    }
  }
  return list;
}

// 通用数组型扩展点收集（带插件 slug）
export interface ResolvedDefinition {
  pluginSlug: string;
  pluginName: string;
  // 扩展点元素类型各不相同，调用方按具体扩展点断言
  def: any;
}

export async function collectPluginDefinitions(point: keyof ExtensionHandlers): Promise<ResolvedDefinition[]> {
  if (!g.__rnPlugins) await bootPlugins();
  const out: ResolvedDefinition[] = [];
  for (const plugin of g.__rnPlugins || []) {
    const value = (plugin.handlers as Record<string, unknown>)[point as string];
    if (value === null || value === undefined) continue;

    // 扩展点有两种形态：直接数组（声明式）或函数返回数组（函数型 SPI，如 injectHeaderAction / editorCreate）
    let resolved: unknown = value;
    if (typeof value === 'function') {
      try {
        resolved = await (value as () => unknown)();
      } catch (err) {
        // 单个插件函数抛错只跳过该插件，不影响其他插件
        console.error(`[Plugin] ${plugin.slug} ${String(point)} failed:`, err);
        continue;
      }
    }
    if (resolved === null || resolved === undefined) continue;

    const items = Array.isArray(resolved) ? resolved : [resolved];
    for (const def of items) {
      out.push({ pluginSlug: plugin.slug, pluginName: plugin.meta.name, def });
    }
  }
  return out;
}
