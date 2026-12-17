// lib/notify/templates.ts — 邮件模板默认值与数据库覆盖
// 后台「邮件记录 → 模板」可以改主题与 HTML，变量用 {{name}} 占位
import 'server-only';
import { db } from '../prisma';

export interface MailTemplateDef {
  scene: string;
  label: string;
  subject: string;
  html: string;
  vars: string[];
}

/** 各场景默认模板与可用变量 */
export const MAIL_TEMPLATE_DEFS: MailTemplateDef[] = [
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

export function getMailTemplateDef(scene: string): MailTemplateDef | undefined {
  return MAIL_TEMPLATE_DEFS.find((t) => t.scene === scene);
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

/** 后台列表：默认模板 + 是否已自定义 */
export async function listMailTemplates(): Promise<
  Array<MailTemplateDef & { custom: boolean }>
> {
  let customs = new Map<string, { subject: string; html: string }>();
  try {
    const rows = await db.mailTemplate.findMany();
    customs = new Map(rows.map((r) => [r.scene, { subject: r.subject, html: r.html }]));
  } catch {
    // 表未就绪时退回默认模板
  }
  return MAIL_TEMPLATE_DEFS.map((def) => {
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
