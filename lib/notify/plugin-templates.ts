// lib/notify/plugin-templates.ts — 插件注册的自定义通知模板（进程内注册表）
// 与 templates.ts 分离，避免插件引擎与通知层互相依赖
export interface PluginMailTemplateMeta {
  /** 场景 ID，建议 `<插件slug>.<名称>`；与内置场景同名时内置优先 */
  scene: string;
  /** 后台展示的中文名 */
  label: string;
  /** 默认主题，变量写成 {{name}} */
  subject: string;
  /** 默认 HTML 正文 */
  html: string;
  /** 变量名 → 中文说明，展示在后台模板页 */
  vars: Record<string, string>;
  /** 注册方插件目录标识，卸载/重载时据此清理 */
  pluginSlug: string;
}

type Store = Map<string, PluginMailTemplateMeta>;

const g = globalThis as unknown as { __rnNotifyPluginTemplates?: Store };

function store(): Store {
  if (!g.__rnNotifyPluginTemplates) g.__rnNotifyPluginTemplates = new Map();
  return g.__rnNotifyPluginTemplates;
}

/** 插件启动时登记模板；同场景后注册的覆盖先注册的 */
export function registerPluginMailTemplate(meta: PluginMailTemplateMeta): void {
  store().set(meta.scene, meta);
}

/** 插件重载/卸载时清理其登记的模板 */
export function clearPluginMailTemplates(pluginSlug: string): void {
  for (const [scene, meta] of store()) {
    if (meta.pluginSlug === pluginSlug) store().delete(scene);
  }
}

export function clearAllPluginMailTemplates(): void {
  store().clear();
}

export function listPluginMailTemplates(): PluginMailTemplateMeta[] {
  return [...store().values()];
}

export function getPluginMailTemplate(scene: string): PluginMailTemplateMeta | null {
  return store().get(scene) ?? null;
}
