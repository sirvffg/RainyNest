// lib/notify/inbox.ts — 站内消息：类型登记、通知偏好、写入收件箱
// 站内消息与邮件/短信共用「通知类型」登记表，偏好按类型 × 渠道（站内/邮件/短信）分别开关
import 'server-only';
import { db } from '@/lib/prisma';

export type NotificationAudience = 'all' | 'author' | 'owner';

export interface NotificationTypeDef {
  key: string;
  label: string;
  description: string;
  group: string;
  /** 可见人群：所有人 / 有创作权限的作者 / 站长，可多选 */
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
    description: '我发表的评论通过了审核',
    group: '评论',
    audience: ['all'],
    channels: ALL_CHANNELS,
  },
  {
    key: 'post-comment',
    label: '我的文章新评论',
    description: '我发布的文章收到新评论',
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
    description: '我的投稿提交审核与审核结果',
    group: '内容',
    audience: ['author', 'owner'],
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
};

export function sceneNotificationType(scene: string): NotificationType | null {
  return SCENE_TYPE[scene] ?? null;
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
