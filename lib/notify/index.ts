// lib/notify/index.ts — 系统统一通知层
// 所有业务通知（验证码 / 评论 / 友链申请）统一从这里发起，内部按启用通道分发：
//   邮件 → lib/mailer（SMTP / 阿里云 / 腾讯云 / 通用 API）
//   短信 → lib/sms（阿里云 / 腾讯云，插件 notifier 可接管）
// 新增业务场景只需在 NotifyMessage 里加一个分支，调用方各自不再直连邮件或短信。
import 'server-only';
import type { SiteSetting } from '@prisma/client';
import { getSiteSetting } from '../site';
import { db } from '../prisma';
import { sendMail } from '../mailer';
import { normalizePhone, sendSms } from '../sms';
import { getMailTemplateDef, getMailTemplateOverride, fillTemplate, wrapMailHtml } from './templates';
import {
  getNotificationPrefs,
  sceneNotificationType,
  createInAppNotification,
  NOTIFICATION_TYPE_DEFS,
  NOTIFICATION_CHANNELS,
  defaultNotificationPrefs,
  saveNotificationPrefs,
  findUserByEmail,
  type NotificationType,
} from './inbox';

export {
  createInAppNotification,
  NOTIFICATION_TYPE_DEFS,
  NOTIFICATION_CHANNELS,
  defaultNotificationPrefs,
  saveNotificationPrefs,
  findUserByEmail,
};

export type NotifyScene =
  | 'code'
  | 'comment-approved'
  | 'comment-reply'
  | 'new-comment'
  | 'link-application'
  | 'link-application-approved'
  | 'link-application-rejected'
  | 'ban-appeal'
  | 'ban-appeal-result'
  | 'test';

export type NotifyMessage = (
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
  | { scene: 'link-application-approved'; name: string; url: string }
  | { scene: 'link-application-rejected'; name: string; url: string; note?: string }
  | { scene: 'ban-appeal'; ip: string; account: string; reason: string; content: string }
  | { scene: 'ban-appeal-result'; ip: string; statusText: string; reply: string; appealUrl?: string }
  | { scene: 'test' }
) & {
  /** 覆盖场景默认的通知类型：同一场景发给不同人群（作者 / 站长）时区分偏好 */
  prefType?: NotificationType;
};

export interface NotifyResult {
  mail?: { ok: boolean; error?: string };
  sms?: { ok: boolean; error?: string };
}

export interface NotifyTargets {
  email?: string | null;
  phone?: string | null;
  /** 收件用户 ID：提供时按该用户的「通知类型 × 邮件/短信」偏好过滤 */
  userId?: string | null;
}

/** 组装模板变量：所有场景共用 siteName / siteUrl，其余按场景补充 */
function buildMailVars(message: NotifyMessage, site: SiteSetting): Record<string, string> {
  const siteName = site.title || 'RainyNest';
  const base = { siteName, siteUrl: site.url || '' };
  switch (message.scene) {
    case 'code':
      return { ...base, code: message.code };
    case 'comment-approved':
      return { ...base, title: message.title, content: message.content, url: message.url || site.url };
    case 'comment-reply':
      return {
        ...base,
        title: message.title,
        replier: message.replier,
        content: message.content,
        url: message.url || site.url,
      };
    case 'new-comment':
      return {
        ...base,
        title: message.title,
        author: message.author,
        content: message.content,
        pendingText: message.pending ? '新评论待审核' : '新评论通知',
        url: message.url || site.url,
      };
    case 'link-application':
      return {
        ...base,
        name: message.name,
        url: message.url,
        reviewUrl: `${site.url}/console/links/applications`,
      };
    case 'link-application-approved':
      return { ...base, name: message.name, url: message.url, linksUrl: `${site.url}/links` };
    case 'link-application-rejected':
      return { ...base, name: message.name, url: message.url, note: message.note || '' };
    case 'ban-appeal':
      return {
        ...base,
        ip: message.ip,
        account: message.account,
        reason: message.reason,
        content: message.content,
        reviewUrl: `${site.url}/console/system/bans`,
      };
    case 'ban-appeal-result':
      return {
        ...base,
        ip: message.ip,
        statusText: message.statusText,
        reply: message.reply,
        appealUrl: message.appealUrl || `${site.url}/banned`,
      };
    case 'test':
      return base;
  }
}

/** 按场景渲染邮件：默认模板 + 后台模板覆盖，变量用 {{name}} 替换，正文套统一外壳 */
async function renderMailByScene(
  scene: string,
  vars: Record<string, string>
): Promise<{ subject: string; html?: string; text?: string }> {
  const def = getMailTemplateDef(scene);
  const override = await getMailTemplateOverride(scene);
  const subject = fillTemplate(override?.subject || def?.subject || '', vars);
  const filled = fillTemplate(override?.html || def?.html || '', vars).trim();
  const html = filled ? await wrapMailHtml(filled, vars) : '';
  return { subject, html: html || undefined, text: html ? undefined : subject };
}

/** 内置场景的邮件渲染：变量由 NotifyMessage 决定 */
async function renderMail(
  message: NotifyMessage,
  site: SiteSetting
): Promise<{ subject: string; html?: string; text?: string }> {
  return renderMailByScene(message.scene, buildMailVars(message, site));
}

/** 按场景 + 自定义变量渲染邮件：供不走 dispatch 的一次性邮件（如自动建号通知）复用后台模板 */
export async function renderSceneMail(
  scene: string,
  vars: Record<string, string>
): Promise<{ subject: string; html?: string; text?: string }> {
  return renderMailByScene(scene, vars);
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
    case 'link-application-approved':
      return {
        template: 'notice',
        vars: { name: clip(message.name), url: clip(`${site.url}/links`, 40) },
      };
    case 'link-application-rejected':
      return {
        template: 'notice',
        vars: { name: clip(message.name), url: clip(site.url, 40) },
      };
    case 'ban-appeal':
    case 'ban-appeal-result':
      // 封禁申诉只发邮件与站内消息，短信模板只有一个通用通知模板，这里不套用
      return null;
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
    const rendered = await renderMail(message, site);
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

/** 给单个用户发通知：邮件始终发送，短信需在设置里开启「用户通知发短信」；同时遵循用户自己的渠道偏好 */
export async function notifyUser(
  message: NotifyMessage,
  targets: NotifyTargets
): Promise<NotifyResult> {
  const site = await getSiteSetting();
  let email = targets.email;
  let phone = site.smsUserNotifyEnabled ? targets.phone : null;

  const type = message.prefType ?? sceneNotificationType(message.scene);
  if (targets.userId && type) {
    const prefs = await getNotificationPrefs(targets.userId);
    if (!prefs[type].email) email = null;
    if (!prefs[type].sms) phone = null;
  }

  return dispatch(message, { email, phone });
}

/** 给非注册联系人发通知（友链申请人等）：邮箱与手机都按站点通道能力发送，不受用户短信开关影响 */
export async function notifyContact(
  message: NotifyMessage,
  targets: NotifyTargets
): Promise<NotifyResult> {
  return dispatch(message, targets);
}

/** 站长联系方式：优先取带「站长」标识的用户，未设置时回退到站点设置里的联系邮箱与站长手机号 */
export async function getSiteOwnerContact(): Promise<NotifyTargets> {
  const owner = await db.user.findFirst({
    where: { siteOwner: true },
    select: { id: true, email: true, phone: true },
  });
  return { userId: owner?.id ?? null, email: owner?.email ?? null, phone: owner?.phone ?? null };
}

/** 给站长发通知：站长用户的邮箱 + 手机号（短信需开启「站长通知发短信」），未设置站长时回退站点设置 */
export async function notifyAdmins(message: NotifyMessage): Promise<NotifyResult> {
  const site = await getSiteSetting();
  const owner = await getSiteOwnerContact();
  let email = owner.email || site.email;
  let phone = site.smsNotifyEnabled ? owner.phone || site.adminPhone : null;

  const type = message.prefType ?? sceneNotificationType(message.scene);
  if (owner.userId && type) {
    const prefs = await getNotificationPrefs(owner.userId);
    if (!prefs[type].email) email = null;
    if (!prefs[type].sms) phone = null;
  }

  return dispatch(message, { email, phone });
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

// ═══════════════ 插件自定义通知 ═══════════════

export interface PluginNoticeOptions {
  /** 插件登记过的场景 ID */
  scene: string;
  /** 模板变量；siteName / siteUrl 会自动注入 */
  vars?: Record<string, string>;
  email?: string | null;
  phone?: string | null;
}

/**
 * 插件通过统一接口发通知：使用插件登记（或被后台编辑过）的模板渲染并发送
 * 邮件走 sendMail（自动落通知记录）；短信受服务商模板限制，固定用通知模板
 */
export async function sendPluginNotice(options: PluginNoticeOptions): Promise<NotifyResult> {
  const def = getMailTemplateDef(options.scene);
  if (!def) throw new Error(`通知场景未登记：${options.scene}`);

  const site = await getSiteSetting();
  const vars: Record<string, string> = {
    siteName: site.title || 'RainyNest',
    siteUrl: site.url || '',
    ...(options.vars ?? {}),
  };
  const result: NotifyResult = {};

  const email = (options.email || '').trim();
  if (email && site.mailEnabled !== false) {
    const rendered = await renderMailByScene(options.scene, vars);
    const sent = await sendMail(email, { ...rendered, scene: options.scene });
    result.mail = { ok: sent.ok, error: sent.ok ? undefined : sent.error };
  }

  const phone = normalizePhone(options.phone);
  if (phone && site.smsEnabled && site.smsProvider !== 'none') {
    const sent = await sendSms({
      phone,
      template: 'notice',
      // 服务商通知模板只有 name、url 两个变量
      vars: { name: clip(vars.name || def.label), url: clip(vars.url || site.url, 40) },
      scene: options.scene,
    });
    result.sms = { ok: sent.ok, error: sent.ok ? undefined : sent.error };
  }

  return result;
}
