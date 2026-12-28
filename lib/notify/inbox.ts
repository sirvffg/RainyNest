// lib/notify/inbox.ts — 站内消息：类型登记、通知偏好、写入收件箱
// 站内消息与邮件/短信共用「通知类型」登记表，偏好按类型 × 渠道（站内/邮件/短信）分别开关
import 'server-only';
import { db } from '@/lib/prisma';
import {
  isMailConfigured,
  isSmsConfigured,
  type MailChannelConfig,
  type SmsChannelConfig,
} from '@/lib/channel-ready';

/**
 * 可见人群：
 * - all：所有登录用户
 * - non-super-admin：非超级管理员（评论可能进入审核的用户）
 * - author：有文章 / 页面创作权限且不是站长的作者
 * - review：参与投稿审核的人（站长，或有文章权限但不能直接发布的作者）
 * - owner：站长（带 siteOwner 标识）
 * 可多选，命中任意一项即展示。
 */
export type NotificationAudience = 'all' | 'non-super-admin' | 'author' | 'review' | 'owner';

export interface NotificationTypeDef {
  key: string;
  label: string;
  description: string;
  group: string;
  /** 可见人群，可多选；未命中的人群看不到该类型配置 */
  audience: NotificationAudience[];
  /** 该类型实际支持的发送渠道，前端只为支持的渠道渲染开关 */
  channels: NotificationChannel[];
}

const ALL_CHANNELS: NotificationChannel[] = ['inApp', 'email', 'sms'];

// 通知类型登记表：新增类型只需在这里补一项，前端矩阵与接口校验自动生效
export const NOTIFICATION_TYPE_DEFS: NotificationTypeDef[] = [
  {
    key: 'comment-reply',
    label: '评论回复',
    description: '有人回复了我的评论',
    group: '评论',
    audience: ['all'],
    channels: ALL_CHANNELS,
  },
  {
    key: 'comment-approved',
    label: '评论审核结果',
    description: '我发表的评论通过了审核（超级管理员评论免审）',
    group: '评论',
    audience: ['non-super-admin'],
    channels: ALL_CHANNELS,
  },
  {
    key: 'post-comment',
    label: '我的文章新评论',
    description: '我发布的文章或页面收到新评论',
    group: '评论',
    audience: ['author'],
    channels: ALL_CHANNELS,
  },
  {
    key: 'site-new-comment',
    label: '全站新评论提醒',
    description: '站长专享：站点任意文章收到新评论',
    group: '评论',
    audience: ['owner'],
    channels: ALL_CHANNELS,
  },
  {
    key: 'post-review',
    label: '文章审核',
    description: '投稿提交审核与审核结果（站长还会收到待审核提醒）',
    group: '内容',
    audience: ['review'],
    // 当前投稿审核只发站内消息，不发送邮件/短信，因此只展示站内开关
    channels: ['inApp'],
  },
  {
    key: 'link-application',
    label: '友链申请',
    description: '收到新的友链申请（站长）',
    group: '友链',
    audience: ['owner'],
    channels: ALL_CHANNELS,
  },
  {
    key: 'link-result',
    label: '友链审核结果',
    description: '我的友链申请审核结果',
    group: '友链',
    audience: ['all'],
    channels: ALL_CHANNELS,
  },
  {
    key: 'ban-appeal',
    label: '封禁申诉',
    description: '站长专享：访客或封禁账号提交了申诉',
    group: '用户',
    audience: ['owner'],
    // 申诉需要站长及时处理：站内消息 + 邮件（短信模板不适用，故不开放短信）
    channels: ['inApp', 'email'],
  },
];

export const NOTIFICATION_TYPES = NOTIFICATION_TYPE_DEFS.map((t) => t.key);

export type NotificationType = (typeof NOTIFICATION_TYPE_DEFS)[number]['key'];
export type NotificationChannel = 'inApp' | 'email' | 'sms';
export type ChannelPrefs = Record<NotificationChannel, boolean>;
export type NotificationPrefs = Record<NotificationType, ChannelPrefs>;

export const NOTIFICATION_CHANNELS: { key: NotificationChannel; label: string }[] = [
  { key: 'inApp', label: '站内消息' },
  { key: 'email', label: '邮件' },
  { key: 'sms', label: '短信' },
];

/** 邮件通道是否可用：需开启「邮件通知」总开关且发件通道已配置完成 */
export function isMailChannelEnabled(
  settings: { mailEnabled?: boolean | null } & MailChannelConfig
): boolean {
  return settings.mailEnabled !== false && isMailConfigured(settings);
}

/** 短信通道是否可用：需开启「短信通知」、选好服务商且配置完整 */
export function isSmsChannelEnabled(
  settings: { smsEnabled?: boolean | null; smsProvider?: string | null } & SmsChannelConfig
): boolean {
  return (
    Boolean(settings.smsEnabled) &&
    settings.smsProvider !== 'none' &&
    isSmsConfigured(settings)
  );
}

/**
 * 按后台「通知」总开关裁剪前台可配置渠道：
 * 站内消息始终可用，邮件跟随 mailEnabled + 配置完整，短信跟随 smsEnabled + 服务商 + 配置完整。
 */
export function availableNotificationChannels(
  settings: { mailEnabled?: boolean | null; smsEnabled?: boolean | null; smsProvider?: string | null } &
    MailChannelConfig &
    SmsChannelConfig
): { key: NotificationChannel; label: string }[] {
  return NOTIFICATION_CHANNELS.filter((channel) => {
    if (channel.key === 'inApp') return true;
    if (channel.key === 'email') return isMailChannelEnabled(settings);
    if (channel.key === 'sms') return isSmsChannelEnabled(settings);
    return false;
  });
}

/** 默认全部渠道开启：站点总开关 / 未配置发信服务时仍会由发送层拦截 */
export function defaultNotificationPrefs(): NotificationPrefs {
  const result = {} as NotificationPrefs;
  for (const type of NOTIFICATION_TYPES) {
    result[type] = { inApp: true, email: true, sms: true };
  }
  return result;
}

/** 读取用户偏好：数据库缺省 / 字段缺失时回落到默认值 */
export async function getNotificationPrefs(userId: string): Promise<NotificationPrefs> {
  const prefs = defaultNotificationPrefs();
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { notifyPrefs: true },
  });
  if (!user?.notifyPrefs) return prefs;

  try {
    const parsed = JSON.parse(user.notifyPrefs) as Record<string, Partial<ChannelPrefs>>;
    if (!parsed || typeof parsed !== 'object') return prefs;
    for (const type of NOTIFICATION_TYPES) {
      const value = parsed[type];
      if (!value || typeof value !== 'object') continue;
      for (const channel of ['inApp', 'email', 'sms'] as NotificationChannel[]) {
        if (typeof value[channel] === 'boolean') {
          prefs[type][channel] = value[channel] as boolean;
        }
      }
    }
  } catch {
    /* 配置损坏时按默认值处理 */
  }
  return prefs;
}

/** 保存用户偏好：只接受登记表中的类型与布尔值，非法项忽略 */
export async function saveNotificationPrefs(
  userId: string,
  input: unknown
): Promise<NotificationPrefs> {
  const current = await getNotificationPrefs(userId);
  if (input && typeof input === 'object') {
    const raw = input as Record<string, Record<string, unknown> | undefined>;
    for (const type of NOTIFICATION_TYPES) {
      const value = raw[type];
      if (!value || typeof value !== 'object') continue;
      const def = NOTIFICATION_TYPE_DEFS.find((item) => item.key === type);
      for (const channel of ['inApp', 'email', 'sms'] as NotificationChannel[]) {
        // 只保存该类型实际支持的渠道，避免出现无效开关配置
        if (!def?.channels.includes(channel)) continue;
        if (typeof value[channel] === 'boolean') {
          current[type][channel] = value[channel] as boolean;
        }
      }
    }
  }
  await db.user.update({
    where: { id: userId },
    data: { notifyPrefs: JSON.stringify(current) },
  });
  return current;
}

/** 场景 → 通知类型：邮件 / 短信发送前按类型检查用户偏好 */
const SCENE_TYPE: Record<string, NotificationType> = {
  'comment-reply': 'comment-reply',
  'comment-approved': 'comment-approved',
  'new-comment': 'post-comment',
  'link-application': 'link-application',
  'link-application-approved': 'link-result',
  'link-application-rejected': 'link-result',
  // 申诉提交（站长）与处理结果（申诉人）共用同一个通知类型开关
  'ban-appeal': 'ban-appeal',
  'ban-appeal-result': 'ban-appeal',
};

export function sceneNotificationType(scene: string): NotificationType | null {
  return SCENE_TYPE[scene] ?? null;
}

/**
 * 规范化站内消息的跳转地址：历史版本曾写入 /post/<slug>（含站点绝对地址），
 * 统一改为站点实际路由 /blog/<slug>，避免点开消息 404。
 */
export function normalizeNotificationUrl(raw: string | null): string | null {
  if (!raw) return raw;
  const legacy = raw.match(/^(?:https?:\/\/[^/?#]+)?\/post(?=[/?#]|$)(.*)$/);
  return legacy ? `/blog${legacy[1] || ''}` : raw;
}

export interface InAppNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  content?: string | null;
  url?: string | null;
}

/**
 * 写入站内消息：尊重用户「站内消息」渠道开关，失败不影响业务主流程。
 */
export async function createInAppNotification(input: InAppNotificationInput): Promise<void> {
  try {
    const prefs = await getNotificationPrefs(input.userId);
    if (!prefs[input.type]?.inApp) return;

    await db.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title.slice(0, 200),
        content: input.content ? input.content.slice(0, 1000) : null,
        url: input.url ? input.url.slice(0, 500) : null,
      },
    });
  } catch (err) {
    console.error('[Notify] 站内消息写入失败:', err);
  }
}

/** 按邮箱查注册用户（友链申请人等只有联系方式时使用） */
export async function findUserByEmail(email: string | null | undefined) {
  const value = (email || '').trim();
  if (!value) return null;
  return db.user.findUnique({
    where: { email: value },
    select: { id: true, email: true, phone: true, status: true },
  });
}
