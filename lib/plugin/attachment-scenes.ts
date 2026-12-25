// lib/plugin/attachment-scenes.ts — 插件注册的附件上传场景（进程内注册表）
// 与验证码场景同一套模式：插件在 index.ts 里调用 ctx.attachmentScenes.register 主动登记，
// 「设置 → 附件 → 存储」只展示已登记的插件场景；宿主不再按路由 upload:true 自动扫描列出。
export type PluginAttachmentSceneKind = 'admin' | 'uc' | 'frontend';

export interface PluginAttachmentSceneInput {
  /** 完整场景标识：plugin:admin|uc|frontend:<插件slug>:<路径> */
  scene: string;
  label: string;
  description?: string;
  /** 页面入口地址（可选，便于后台展示跳转） */
  href?: string;
}

export interface PluginAttachmentSceneMeta extends PluginAttachmentSceneInput {
  pluginSlug: string;
  pluginName?: string;
  kind: PluginAttachmentSceneKind;
  path: string;
}

type Store = Map<string, PluginAttachmentSceneMeta>;

const g = globalThis as unknown as { __rnAttachmentPluginScenes?: Store };

function store(): Store {
  if (!g.__rnAttachmentPluginScenes) g.__rnAttachmentPluginScenes = new Map();
  return g.__rnAttachmentPluginScenes;
}

/** 解析场景标识：plugin:<kind>:<slug>:<path> */
export function parseAttachmentScene(scene: string):
  | { kind: PluginAttachmentSceneKind; slug: string; path: string }
  | null {
  const match = /^plugin:(admin|uc|frontend):([a-z0-9][a-z0-9-]*):(.*)$/i.exec(scene.trim());
  if (!match) return null;
  return {
    kind: match[1].toLowerCase() as PluginAttachmentSceneKind,
    slug: match[2],
    path: match[3],
  };
}

/** 插件启动时登记附件场景；scene 格式与所属插件必须在注册入口校验 */
export function registerPluginAttachmentScene(meta: PluginAttachmentSceneMeta): void {
  store().set(`${meta.pluginSlug}:${meta.scene}`, meta);
}

/** 插件重载/卸载时清理其登记的场景 */
export function clearPluginAttachmentScenes(pluginSlug: string): void {
  for (const [key, meta] of store()) {
    if (meta.pluginSlug === pluginSlug) store().delete(key);
  }
}

export function clearAllPluginAttachmentScenes(): void {
  store().clear();
}

export function listPluginAttachmentScenes(): PluginAttachmentSceneMeta[] {
  return [...store().values()];
}
