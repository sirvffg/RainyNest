// lib/notify/index.ts — 系统统一通知层
// 所有业务通知（验证码 / 评论 / 友链申请）统一从这里发起，内部按启用通道分发：
//   邮件 → lib/mailer（SMTP / 阿里云 / 腾讯云 / 通用 API）
//   短信 → lib/sms（阿里云 / 腾讯云，插件 notifier 可接管）
// 新增业务场景只需在 NotifyMessage 里加一个分支，调用方各自不再直连邮件或短信。
import 'server-only';
import type { SiteSetting } from '@prisma/client';
import { getSiteSetting } from '../site';
import { sendMail } from '../mailer';
import { normalizePhone, sendSms } from '../sms';

export type NotifyScene =
  | 'code'
  | 'comment-approved'
  | 'comment-reply'
  | 'new-comment'
  | 'link-application'
  | 'test';

export type NotifyMessage =
  | { scene: 'code'; code: string }
  | { scene: 'comment-approved'; title: string; content: string; url?: string }
  | { scene: 'comment-reply'; title: string; replier: string; content: string; url?: string }
  | {
      scene: 'new-comment';
      title: string;
      author: string;
      content: string;
      pending: boolean;
      url?: string;
    }
  | { scene: 'link-application'; name: string; url: string }
  | { scene: 'test' };

export interface NotifyResult {
  mail?: { ok: boolean; error?: string };
  sms?: { ok: boolean; error?: string };
}

export interface NotifyTargets {
  email?: string | null;
  phone?: string | null;
}

/** 邮件正文渲染：每个场景一条 */
function renderMail(
  message: NotifyMessage,
  site: SiteSetting
): { subject: string; html?: string; text?: string } {
  const siteName = site.title || 'RainyNest';
  switch (message.scene) {
    case 'code':
      return {
        subject: `【${siteName}】验证码`,
        html: `<p>你的验证码是：<strong style="font-size: 24px; letter-spacing: 4px;">${message.code}</strong></p><p>5 分钟内有效，请勿泄露给他人。</p>`,
      };
    case 'comment-approved':
      return {
        subject: `你的评论已通过审核 - ${message.title}`,
        html: `<p>你在文章 <strong>${message.title}</strong> 下的评论已通过审核。</p><blockquote>${message.content}</blockquote>`,
      };
    case 'comment-reply':
      return {
        subject: `你的评论收到了新回复 - ${message.title}`,
        html: `<p><strong>${message.replier}</strong> 回复了你在 <em>${message.title}</em> 下的评论：</p><blockquote>${message.content}</blockquote>`,
      };
    case 'new-comment':
      return {
        subject: `${message.pending ? '新评论待审核' : '新评论通知'} - ${message.title}`,
        html: `<p><strong>${message.author}</strong> 在 <em>${message.title}</em> 下发表了评论：</p><blockquote>${message.content}</blockquote>`,
      };
    case 'link-application':
      return {
        subject: `新的友链申请 - ${message.name}`,
        html: `<p><strong>${message.name}</strong> 申请添加友链：</p><p><a href="${message.url}">${message.url}</a></p><p><a href="${site.url}/console/links?tab=applications">去审核</a></p>`,
      };
    case 'test':
      return {
        subject: `【${siteName}】通知通道测试`,
        text: '这是一封通知通道连通性测试 收到说明通道可用',
      };
  }
}

/** 短信渲染：注册的验证码模板只有一个变量 code，通知模板固定两个变量 name、url */
function renderSms(
  message: NotifyMessage,
  site: SiteSetting
): { template: 'verify' | 'notice'; vars: Record<string, string> } | null {
  switch (message.scene) {
    case 'code':
      return { template: 'verify', vars: { code: message.code } };
    case 'test':
      return null;
    case 'comment-approved':
      return {
        template: 'notice',
        vars: { name: clip(message.title), url: message.url || site.url },
      };
    case 'comment-reply':
      return {
        template: 'notice',
        vars: { name: clip(message.title), url: message.url || site.url },
      };
    case 'new-comment':
      return {
        template: 'notice',
        vars: { name: clip(message.title), url: message.url || site.url },
      };
    case 'link-application':
      return {
        template: 'notice',
        vars: { name: clip(message.name), url: clip(message.url, 40) },
      };
  }
}

/** 短信模板变量有长度限制，标题超长时截断 */
function clip(text: string, max = 18): string {
  const value = String(text || '');
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** 内部统一分发：先渲染再按通道发送，任一通道失败不影响另一通道 */
async function dispatch(message: NotifyMessage, targets: NotifyTargets): Promise<NotifyResult> {
  const site = await getSiteSetting();
  const result: NotifyResult = {};

  const email = (targets.email || '').trim();
  if (email && site.mailEnabled !== false) {
    const rendered = renderMail(message, site);
    const sent = await sendMail(email, { ...rendered, scene: message.scene });
    result.mail = { ok: sent.ok, error: sent.ok ? undefined : sent.error };
  }

  const phone = normalizePhone(targets.phone);
  const sms = renderSms(message, site);
  if (phone && sms && site.smsEnabled && site.smsProvider !== 'none') {
    const sent = await sendSms({
      phone,
      template: sms.template,
      vars: sms.vars,
      scene: message.scene,
    });
    result.sms = { ok: sent.ok, error: sent.ok ? undefined : sent.error };
  }

  return result;
}

/** 给单个用户发通知：邮件始终发送，短信需在设置里开启「用户通知发短信」 */
export async function notifyUser(
  message: NotifyMessage,
  targets: NotifyTargets
): Promise<NotifyResult> {
  const site = await getSiteSetting();
  return dispatch(message, {
    email: targets.email,
    phone: site.smsUserNotifyEnabled ? targets.phone : null,
  });
}

/** 给站长发通知：站点邮箱 + 站长手机号（短信需开启「站长通知发短信」） */
export async function notifyAdmins(message: NotifyMessage): Promise<NotifyResult> {
  const site = await getSiteSetting();
  return dispatch(message, {
    email: site.email,
    phone: site.smsNotifyEnabled ? site.adminPhone : null,
  });
}

/** 发送验证码（邮箱 / 手机），供 lib/verification.ts 统一调用 */
export async function sendCode(
  channel: 'mail' | 'sms',
  target: string,
  code: string
): Promise<NotifyResult> {
  const message: NotifyMessage = { scene: 'code', code };
  return channel === 'sms'
    ? dispatch(message, { phone: target })
    : dispatch(message, { email: target });
}
