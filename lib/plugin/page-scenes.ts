// lib/plugin/page-scenes.ts — 插件页面上传场景（读取插件主动注册的附件场景）
// 插件在 index.ts 里调用 ctx.attachmentScenes.register 登记场景，
// 「设置 → 附件 → 存储 → 插件页面上传」按注册结果展示；宿主不再扫描路由 upload:true 自动列出。
import 'server-only';
import { bootPlugins } from './engine';
import {
  listPluginAttachmentScenes,
  parseAttachmentScene,
  type PluginAttachmentSceneKind,
} from './attachment-scenes';

export type PluginPageKind = PluginAttachmentSceneKind;

export interface PluginPageScene {
  /** 上传场景标识：plugin:<kind>:<slug>:<path> */
  key: string;
  label: string;
  description?: string;
  pluginName: string;
  pluginSlug: string;
  kind: PluginPageKind;
  path: string;
  /** 页面入口地址（便于后台展示） */
  href: string;
}

const KIND_LABEL: Record<PluginPageKind, string> = {
  admin: '插件后台页面',
  uc: '插件个人中心页面',
  frontend: '插件前台页面',
};

/** 统一生成上传场景标识（与注册要求的格式一致） */
export function pluginSceneKey(kind: PluginPageKind, slug: string, path: string): string {
  const normalized = String(path || '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  return `plugin:${kind}:${slug}:${normalized}`;
}

/** 校验场景标识是否合法（/api/upload 等入口只放行这种格式的插件场景） */
export function isPluginSceneKey(scene: string | null | undefined): boolean {
  return typeof scene === 'string' && parseAttachmentScene(scene) !== null;
}

/** 列出插件通过 ctx.attachmentScenes.register 注册的附件场景（供设置页选择存储库） */
export async function getPluginPageScenes(): Promise<PluginPageScene[]> {
  try {
    await bootPlugins();
  } catch {
    return [];
  }
  const scenes: PluginPageScene[] = [];
  for (const meta of listPluginAttachmentScenes()) {
    const parsed = parseAttachmentScene(meta.scene);
    if (!parsed) continue;
    const path = parsed.path.replace(/^\/+|\/+$/g, '');
    const defaultHref =
      parsed.kind === 'admin'
        ? `/console/plugin-ext/${meta.pluginSlug}/${path}`
        : parsed.kind === 'uc'
          ? `/uc/p/${meta.pluginSlug}${path ? `/${path}` : ''}`
          : `/${path}`;
    scenes.push({
      key: meta.scene,
      label: meta.label || `${KIND_LABEL[parsed.kind]} · ${meta.pluginName || meta.pluginSlug} · ${path || '首页'}`,
      description: meta.description,
      pluginName: meta.pluginName || meta.pluginSlug,
      pluginSlug: meta.pluginSlug,
      kind: parsed.kind,
      path,
      href: meta.href || defaultHref,
    });
  }
  return scenes.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
}
