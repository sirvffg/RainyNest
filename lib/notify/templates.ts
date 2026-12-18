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

/** 邮件模板内联样式：邮件客户端只认内联样式，统一在这里维护 */
const M = {
  eyebrow:
    'margin:0 0 8px;font-size:12px;letter-spacing:1.6px;text-transform:uppercase;color:#8a9bb0;',
  heading: 'margin:0 0 14px;font-size:17px;line-height:1.55;font-weight:600;color:#1f2937;',
  text: 'margin:0 0 14px;font-size:14px;line-height:1.85;color:#3d4859;',
  muted: 'margin:0;font-size:12px;line-height:1.75;color:#93a1b5;',
  quote:
    'margin:0 0 18px;padding:12px 16px;background:#f5f8fc;border-left:3px solid #9db9dd;border-radius:0 10px 10px 0;font-size:13px;line-height:1.85;color:#4a5568;',
  button:
    'display:inline-block;padding:10px 20px;border-radius:10px;background:#3b5f96;color:#ffffff;font-size:13px;font-weight:500;text-decoration:none;',
  codeBox:
    'margin:0 0 18px;padding:18px 20px;background:#f2f6fc;border:1px dashed #cfdcef;border-radius:12px;text-align:center;',
  code:
    'padding-left:10px;font-family:"Courier New",monospace;font-size:30px;font-weight:600;letter-spacing:10px;color:#2f4f7d;',
  link: 'color:#3b5f96;text-decoration:none;word-break:break-all;',
};

/** 各场景默认模板与可用变量 */
const CORE_TEMPLATE_DEFS: CoreTemplateDef[] = [
  {
    scene: 'code',
    label: '验证码',
    subject: '【{{siteName}}】验证码',
    html: `<p style="${M.eyebrow}">验证码</p>
<p style="${M.text}">你正在进行身份验证 请在 5 分钟内输入下面的验证码</p>
<div style="${M.codeBox}"><span style="${M.code}">{{code}}</span></div>
<p style="${M.muted}">如果这不是你的操作 请忽略这封邮件 验证码请勿泄露给他人</p>`,
    vars: ['siteName', 'code'],
  },
  {
    scene: 'comment-approved',
    label: '评论审核通过',
    subject: '你的评论已通过审核 - {{title}}',
    html: `<p style="${M.eyebrow}">评论审核通过</p>
<p style="${M.heading}">{{title}}</p>
<p style="${M.text}">你在该文章下的评论已通过审核 现在可以在页面中看到</p>
<div style="${M.quote}">{{content}}</div>
<p style="margin:0"><a href="{{url}}" style="${M.button}">查看评论</a></p>`,
    vars: ['siteName', 'title', 'content', 'url'],
  },
  {
    scene: 'comment-reply',
    label: '评论收到回复',
    subject: '你的评论收到了新回复 - {{title}}',
    html: `<p style="${M.eyebrow}">收到新回复</p>
<p style="${M.heading}">{{title}}</p>
<p style="${M.text}"><strong style="color:#2f4f7d">{{replier}}</strong> 回复了你在该文章下的评论</p>
<div style="${M.quote}">{{content}}</div>
<p style="margin:0"><a href="{{url}}" style="${M.button}">查看回复</a></p>`,
    vars: ['siteName', 'title', 'replier', 'content', 'url'],
  },
  {
    scene: 'new-comment',
    label: '新评论待审核',
    subject: '{{pendingText}} - {{title}}',
    html: `<p style="${M.eyebrow}">{{pendingText}}</p>
<p style="${M.heading}">{{title}}</p>
<p style="${M.text}"><strong style="color:#2f4f7d">{{author}}</strong> 发表了新评论 等待你的审核</p>
<div style="${M.quote}">{{content}}</div>
<p style="margin:0"><a href="{{url}}" style="${M.button}">前往处理</a></p>`,
    vars: ['siteName', 'title', 'author', 'content', 'pendingText', 'url'],
  },
  {
    scene: 'link-application',
    label: '友链申请',
    subject: '新的友链申请 - {{name}}',
    html: `<p style="${M.eyebrow}">新的友链申请</p>
<p style="${M.heading}">{{name}}</p>
<p style="${M.text}">申请将站点加入你的友链列表</p>
<div style="${M.quote}"><a href="{{url}}" style="${M.link}">{{url}}</a></div>
<p style="margin:0"><a href="{{reviewUrl}}" style="${M.button}">去审核</a></p>`,
    vars: ['siteName', 'name', 'url', 'reviewUrl'],
  },
  {
    scene: 'link-application-approved',
    label: '友链申请通过',
    subject: '你的友链申请已通过 - {{siteName}}',
    html: `<p style="${M.eyebrow}">友链申请已通过</p>
<p style="${M.heading}">{{name}}</p>
<p style="${M.text}">你提交的友链已通过审核 并展示在友链页</p>
<div style="${M.quote}"><a href="{{url}}" style="${M.link}">{{url}}</a></div>
<p style="margin:0"><a href="{{linksUrl}}" style="${M.button}">查看友链页</a></p>`,
    vars: ['siteName', 'name', 'url', 'linksUrl'],
  },
  {
    scene: 'link-application-rejected',
    label: '友链申请未通过',
    subject: '你的友链申请未通过 - {{siteName}}',
    html: `<p style="${M.eyebrow}">友链申请未通过</p>
<p style="${M.heading}">{{name}}</p>
<p style="${M.text}">你提交的友链（<a href="{{url}}" style="${M.link}">{{url}}</a>）未通过审核</p>
<div style="${M.quote}">{{note}}</div>
<p style="${M.muted}">如有疑问可以联系站长</p>`,
    vars: ['siteName', 'name', 'url', 'note'],
  },
  {
    scene: 'test',
    label: '通道测试',
    subject: '【{{siteName}}】通知通道测试',
    html: `<p style="${M.eyebrow}">通道测试</p>
<p style="${M.text}">这是一封通知通道连通性测试邮件 收到说明邮件通道可用</p>
<p style="${M.muted}">无需回复此邮件</p>`,
    vars: ['siteName'],
  },
];

// ═══════════════ 统一邮件外壳（后台可编辑） ═══════════════

/** 外壳存 MailTemplate 表的一条特殊记录，scene 固定为 __layout */
export const MAIL_LAYOUT_SCENE = '__layout';

/** 外壳可用变量：{{content}} 为正文插入点 */
export const MAIL_LAYOUT_VARS: Array<{ name: string; label: string }> = [
  { name: 'content', label: '邮件正文插入点' },
  { name: 'siteName', label: '站点名称' },
  { name: 'siteUrl', label: '站点地址' },
];

/** 默认外壳：品牌名 + 白色卡片 + 页脚 */
export const DEFAULT_MAIL_LAYOUT = `<div style="margin:0;padding:26px 12px;background:#f4f7fb;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;margin:0 auto;">
    <tr><td style="padding:0 4px 12px;font-size:12px;letter-spacing:1.4px;text-transform:uppercase;color:#8a9bb0;">{{siteName}}</td></tr>
    <tr><td style="background:#ffffff;border:1px solid #e6ecf5;border-radius:16px;">
      <div style="height:3px;background:#3b5f96;border-radius:16px 16px 0 0;"></div>
      <div style="padding:28px 28px 26px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;font-size:14px;line-height:1.8;color:#26303d;">
        {{content}}
      </div>
    </td></tr>
    <tr><td style="padding:16px 4px 0;font-size:12px;line-height:1.8;color:#93a1b5;">此邮件由 {{siteName}} 自动发送 请勿直接回复<br /><a href="{{siteUrl}}" style="color:#3b5f96;text-decoration:none;">{{siteUrl}}</a></td></tr>
  </table>
</div>`;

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
  const values = {
    content,
    siteName: vars.siteName || 'RainyNest',
    siteUrl: (vars.siteUrl || '').trim(),
  };
  const filled = fillTemplate(layout, values).trim() || content;
  return /\{\{\s*content\s*\}\}/.test(layout) ? filled : `${filled}\n${content}`;
}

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
