// lib/account-restriction.ts — 未完成验证账号的限制判定
// 仅当站点开启「注册需验证邮箱 / 手机」且对应通知通道可用时，才要求该账号完成验证
import { db } from './prisma';
import type { SiteSetting } from '@prisma/client';
import {
  isMailConfigured,
  isSmsConfigured,
  type MailChannelConfig,
  type SmsChannelConfig,
} from './channel-ready';

export interface UnverifiedFlags {
  needEmail: boolean;
  needPhone: boolean;
  unverified: boolean;
}

const NO_RESTRICTION: UnverifiedFlags = { needEmail: false, needPhone: false, unverified: false };

/** 与 lib/notify/inbox.ts 一致的通道可用判断（避免中间件引入额外依赖） */
function mailChannelAvailable(
  site: { mailEnabled?: boolean | null } & MailChannelConfig
): boolean {
  return site.mailEnabled !== false && isMailConfigured(site);
}

function smsChannelAvailable(
  site: { smsEnabled?: boolean | null; smsProvider?: string | null } & SmsChannelConfig
): boolean {
  return Boolean(site.smsEnabled) && site.smsProvider !== 'none' && isSmsConfigured(site);
}

type UnverifiedSiteSettings = Pick<
  SiteSetting,
  'registerRequireEmail' | 'registerRequirePhone' | 'mailEnabled' | 'smsEnabled' | 'smsProvider'
> &
  MailChannelConfig &
  SmsChannelConfig;

/** 根据站点开关、通道配置与用户验证时间计算未完成验证的项 */
export function resolveUnverifiedFlags(
  site: UnverifiedSiteSettings,
  user: { emailVerified?: Date | null; phoneVerified?: Date | null }
): UnverifiedFlags {
  const needEmail =
    Boolean(site.registerRequireEmail) && mailChannelAvailable(site) && !user.emailVerified;
  const needPhone =
    Boolean(site.registerRequirePhone) && smsChannelAvailable(site) && !user.phoneVerified;
  return { needEmail, needPhone, unverified: needEmail || needPhone };
}

/**
 * 查询用户最新的验证状态（每次直接读库，验证完成后立即解除限制）
 * 站长与超级管理员不受限制
 */
export async function getUserUnverifiedFlags(
  userId: string,
  site: SiteSetting
): Promise<UnverifiedFlags> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      emailVerified: true,
      phoneVerified: true,
      siteOwner: true,
      roles: { select: { role: { select: { name: true } } } },
    },
  });
  if (!user) return NO_RESTRICTION;
  const roleNames = user.roles.map((item) => item.role.name);
  if (user.siteOwner || roleNames.includes('administrator')) return NO_RESTRICTION;
  return resolveUnverifiedFlags(site, user);
}

/**
 * 接口层统一限制检查：返回 null 表示放行，否则返回提示文案
 * @param isReadOnly 当前请求是否只读（GET/HEAD/OPTIONS）
 */
export async function checkUnverifiedRestriction(
  userId: string,
  site: SiteSetting,
  isReadOnly: boolean
): Promise<string | null> {
  const mode = site.unverifiedRestriction;
  if (mode !== 'readonly' && mode !== 'blocked') return null;
  if (mode === 'readonly' && isReadOnly) return null;

  const flags = await getUserUnverifiedFlags(userId, site);
  if (!flags.unverified) return null;
  return mode === 'blocked'
    ? '账号尚未完成验证 暂时无法访问'
    : '账号尚未完成验证 当前为只读模式 无法执行此操作';
}
