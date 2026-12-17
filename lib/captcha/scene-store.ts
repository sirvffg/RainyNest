// lib/captcha/scene-store.ts — 插件注册的人机验证场景（进程内注册表）
// 与 lib/captcha 分离，避免插件引擎与验证码模块循环依赖
export interface PluginCaptchaSceneMeta {
  /** 场景 ID，建议用 `<插件slug>.<名称>` 避免冲突 */
  id: string;
  label: string;
  description?: string;
  pluginSlug: string;
}

type Store = Map<string, PluginCaptchaSceneMeta>;

const g = globalThis as unknown as { __rnCaptchaPluginScenes?: Store };

function store(): Store {
  if (!g.__rnCaptchaPluginScenes) g.__rnCaptchaPluginScenes = new Map();
  return g.__rnCaptchaPluginScenes;
}

/** 插件启动时登记场景；同 ID 后注册的覆盖先注册的 */
export function registerPluginCaptchaScene(meta: PluginCaptchaSceneMeta): void {
  store().set(meta.id, meta);
}

/** 插件重载/卸载时清理其登记的场景 */
export function clearPluginCaptchaScenes(pluginSlug: string): void {
  for (const [id, meta] of store()) {
    if (meta.pluginSlug === pluginSlug) store().delete(id);
  }
}

export function clearAllPluginCaptchaScenes(): void {
  store().clear();
}

export function listPluginCaptchaScenes(): PluginCaptchaSceneMeta[] {
  return [...store().values()];
}
