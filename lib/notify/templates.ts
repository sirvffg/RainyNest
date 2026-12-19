// lib/notify/templates.ts — 邮件模板默认值与数据库覆盖
// 后台「通知记录 → 邮件模板」可以改主题与 HTML，变量用 {{name}} 占位
// 模板来源有两种：内置场景（MAIL_TEMPLATE_DEFS）与插件登记的场景（plugin-templates）
// 纯数据定义在 template-data.ts，发送链路与种子脚本共用同一份，避免内容不一致
import 'server-only';
import { db } from '../prisma';
import {
  getPluginMailTemplate,
  listPluginMailTemplates,
  type PluginMailTemplateMeta,
} from './plugin-templates';
import {
  MAIL_TEMPLATE_DEFS,
  MAIL_LAYOUT_SCENE,
  DEFAULT_MAIL_LAYOUT,
  composeMailHtml,
  resolveVarLabels,
  type MailTemplateDef,
} from './template-data';

export type { MailTemplateDef };
export {
  MAIL_TEMPLATE_DEFS,
  MAIL_LAYOUT_SCENE,
  MAIL_LAYOUT_VARS,
  DEFAULT_MAIL_LAYOUT,
  fillTemplate,
  resolveVarLabels,
} from './template-data';
export { MAIL_VAR_LABELS } from './template-data';

/** 读取外壳：后台覆盖优先，否则默认 */
export async function getMailLayout(): Promise<{ html: string; custom: boolean }> {
  try {
    const row = await db.mailTemplate.findUnique({
      where: { scene: MAIL_LAYOUT_SCENE },
      select: { html: true },
    });
    if (row?.html?.trim()) return { html: row.html, custom: true };
  } catch {
    // 表未就绪时用默认外壳
  }
  return { html: DEFAULT_MAIL_LAYOUT, custom: false };
}

/** 保存外壳覆盖 */
export async function saveMailLayout(html: string): Promise<void> {
  const value = html.trim() || DEFAULT_MAIL_LAYOUT;
  await db.mailTemplate.upsert({
    where: { scene: MAIL_LAYOUT_SCENE },
    create: { scene: MAIL_LAYOUT_SCENE, subject: '', html: value },
    update: { subject: '', html: value },
  });
}

/** 还原默认外壳 */
export async function resetMailLayout(): Promise<void> {
  await db.mailTemplate.deleteMany({ where: { scene: MAIL_LAYOUT_SCENE } });
}

/**
 * 给正文套外壳：{{content}} 为插入点，缺失时追加到末尾
 * 模板只写内容块，发送与后台预览都套这一层
 */
export async function wrapMailHtml(
  content: string,
  vars: { siteName?: string; siteUrl?: string }
): Promise<string> {
  const { html: layout } = await getMailLayout();
  return composeMailHtml(content, layout, vars);
}

/** 插件登记的模板转成统一结构 */
function pluginToDef(meta: PluginMailTemplateMeta): MailTemplateDef {
  const vars = Object.keys(meta.vars);
  return {
    scene: meta.scene,
    label: meta.label,
    subject: meta.subject,
    html: meta.html,
    vars,
    varLabels: { ...resolveVarLabels(vars), ...meta.vars },
    plugin: meta.pluginSlug,
  };
}

/** 内置 + 插件模板（不含数据库覆盖值） */
export function listTemplateDefs(): MailTemplateDef[] {
  const coreScenes = new Set(MAIL_TEMPLATE_DEFS.map((d) => d.scene));
  const pluginDefs = listPluginMailTemplates()
    .filter((meta) => !coreScenes.has(meta.scene))
    .map(pluginToDef);
  return [...MAIL_TEMPLATE_DEFS, ...pluginDefs];
}

/** 场景查找：内置优先，其次插件登记的场景 */
export function getMailTemplateDef(scene: string): MailTemplateDef | undefined {
  const core = MAIL_TEMPLATE_DEFS.find((t) => t.scene === scene);
  if (core) return core;
  const plugin = getPluginMailTemplate(scene);
  return plugin ? pluginToDef(plugin) : undefined;
}

/** 确保插件已加载：插件登记的通知模板在启动时进入注册表 */
export async function ensureNotifyTemplatesReady(): Promise<void> {
  try {
    const { bootPlugins } = await import('../plugin/engine');
    await bootPlugins();
  } catch {
    // 插件系统未就绪时只用内置模板
  }
}

/** 场景 → 中文名映射，供通知记录页展示插件场景 */
export function listNotifySceneLabels(): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const def of listTemplateDefs()) labels[def.scene] = def.label;
  return labels;
}

/** 变量替换：{{ key }} 形式，缺失变量替换为空字符串（实现见 template-data，这里保留导出） */

/** 读取某场景的模板覆盖（没有则返回 null，使用默认模板） */
export async function getMailTemplateOverride(
  scene: string
): Promise<{ subject: string; html: string } | null> {
  try {
    const row = await db.mailTemplate.findUnique({
      where: { scene },
      select: { subject: true, html: true },
    });
    return row ?? null;
  } catch {
    return null;
  }
}

/** 后台列表：默认模板 + 是否已自定义（含插件登记的模板） */
export async function listMailTemplates(): Promise<
  Array<MailTemplateDef & { custom: boolean }>
> {
  await ensureNotifyTemplatesReady();
  let customs = new Map<string, { subject: string; html: string }>();
  try {
    const rows = await db.mailTemplate.findMany();
    customs = new Map(rows.map((r) => [r.scene, { subject: r.subject, html: r.html }]));
  } catch {
    // 表未就绪时退回默认模板
  }
  return listTemplateDefs().map((def) => {
    const custom = customs.get(def.scene);
    return {
      ...def,
      subject: custom?.subject ?? def.subject,
      html: custom?.html ?? def.html,
      custom: Boolean(custom),
    };
  });
}

/** 保存模板覆盖 */
export async function saveMailTemplate(scene: string, subject: string, html: string): Promise<void> {
  await db.mailTemplate.upsert({
    where: { scene },
    create: { scene, subject, html },
    update: { subject, html },
  });
}

/** 还原默认模板（删除覆盖记录） */
export async function resetMailTemplate(scene: string): Promise<void> {
  await db.mailTemplate.deleteMany({ where: { scene } });
}
