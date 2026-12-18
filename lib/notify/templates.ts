// lib/notify/templates.ts — 邮件模板默认值与数据库覆盖
// 后台「通知记录 → 邮件模板」可以改主题与 HTML，变量用 {{name}} 占位
// 模板来源有两种：内置场景（MAIL_TEMPLATE_DEFS）与插件登记的场景（plugin-templates）
import 'server-only';
import { db } from '../prisma';
import {
  getPluginMailTemplate,
  listPluginMailTemplates,
  type PluginMailTemplateMeta,
} from './plugin-templates';

export interface MailTemplateDef {
  scene: string;
  label: string;
  subject: string;
  html: string;
  vars: string[];
  /** 变量名 → 中文说明 */
  varLabels: Record<string, string>;
  /** 来源插件目录标识；内置场景为 null */
  plugin: string | null;
}

/** 变量中文说明：内置场景共用，插件可在 registerTemplate 里自行补充 */
export const MAIL_VAR_LABELS: Record<string, string> = {
  siteName: '站点名称',
  siteUrl: '站点地址',
  code: '验证码',
  title: '文章标题',
  content: '评论内容',
  author: '评论者',
  replier: '回复者',
  pendingText: '审核状态文案',
  name: '名称',
  note: '未通过原因',
  url: '链接地址',
  reviewUrl: '后台审核链接',
  linksUrl: '友链页链接',
};

/** 按变量名生成中文说明；未知变量退回变量名本身 */
export function resolveVarLabels(vars: string[]): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const v of vars) labels[v] = MAIL_VAR_LABELS[v] ?? v;
  return labels;
}

type CoreTemplateDef = Omit<MailTemplateDef, 'varLabels' | 'plugin'>;

/** 各场景默认模板与可用变量 */
const CORE_TEMPLATE_DEFS: CoreTemplateDef[] = [
  {
    scene: 'code',
    label: '验证码',
    subject: '【{{siteName}}】验证码',
    html: '<p>你的验证码是：<strong style="font-size: 24px; letter-spacing: 4px;">{{code}}</strong></p><p>5 分钟内有效，请勿泄露给他人。</p>',
    vars: ['siteName', 'code'],
  },
  {
    scene: 'comment-approved',
    label: '评论审核通过',
    subject: '你的评论已通过审核 - {{title}}',
    html: '<p>你在文章 <strong>{{title}}</strong> 下的评论已通过审核。</p><blockquote>{{content}}</blockquote>',
    vars: ['siteName', 'title', 'content', 'url'],
  },
  {
    scene: 'comment-reply',
    label: '评论收到回复',
    subject: '你的评论收到了新回复 - {{title}}',
    html: '<p><strong>{{replier}}</strong> 回复了你在 <em>{{title}}</em> 下的评论：</p><blockquote>{{content}}</blockquote>',
    vars: ['siteName', 'title', 'replier', 'content', 'url'],
  },
  {
    scene: 'new-comment',
    label: '新评论待审核',
    subject: '{{pendingText}} - {{title}}',
    html: '<p><strong>{{author}}</strong> 在 <em>{{title}}</em> 下发表了评论：</p><blockquote>{{content}}</blockquote>',
    vars: ['siteName', 'title', 'author', 'content', 'pendingText', 'url'],
  },
  {
    scene: 'link-application',
    label: '友链申请',
    subject: '新的友链申请 - {{name}}',
    html: '<p><strong>{{name}}</strong> 申请添加友链：</p><p><a href="{{url}}">{{url}}</a></p><p><a href="{{reviewUrl}}">去审核</a></p>',
    vars: ['siteName', 'name', 'url', 'reviewUrl'],
  },
  {
    scene: 'link-application-approved',
    label: '友链申请通过',
    subject: '你的友链申请已通过 - {{siteName}}',
    html: '<p>你提交的友链 <strong>{{name}}</strong> 已通过审核并展示在友链页：</p><p><a href="{{url}}">{{url}}</a></p><p><a href="{{linksUrl}}">查看友链页</a></p>',
    vars: ['siteName', 'name', 'url', 'linksUrl'],
  },
  {
    scene: 'link-application-rejected',
    label: '友链申请未通过',
    subject: '你的友链申请未通过 - {{siteName}}',
    html: '<p>你提交的友链申请 <strong>{{name}}</strong>（<a href="{{url}}">{{url}}</a>）未通过审核。</p><p>{{note}}</p><p>如有疑问可以联系站长。</p>',
    vars: ['siteName', 'name', 'url', 'note'],
  },
  {
    scene: 'test',
    label: '通道测试',
    subject: '【{{siteName}}】通知通道测试',
    html: '<p>这是一封通知通道连通性测试 收到说明通道可用</p>',
    vars: ['siteName'],
  },
];

export const MAIL_TEMPLATE_DEFS: MailTemplateDef[] = CORE_TEMPLATE_DEFS.map((def) => ({
  ...def,
  varLabels: resolveVarLabels(def.vars),
  plugin: null,
}));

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

/** 变量替换：{{ key }} 形式，缺失变量替换为空字符串 */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => vars[key] ?? '');
}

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
