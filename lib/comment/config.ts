// lib/comment/config.ts — 评论配置读取 / 归一化 / 前端公开视图（Server-only）
import 'server-only';
import { getSiteSetting } from '@/lib/site';
import { getCaptchaConfig, isCaptchaConfigured } from '@/lib/captcha';
import type { Session } from 'next-auth';
import {
  DEFAULT_COMMENT_CONFIG,
  type CommentConfig,
  type PublicCommentConfig,
} from './types';

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** 把数据库中的 JSON 配置与默认值深度合并并做边界约束 */
export function normalizeCommentConfig(raw: string | null | undefined): CommentConfig {
  let parsed: Partial<CommentConfig> = {};
  if (raw) {
    try {
      const value = JSON.parse(raw);
      if (value && typeof value === 'object') parsed = value as Partial<CommentConfig>;
    } catch {
      parsed = {};
    }
  }
  const captcha = (parsed.captcha ?? {}) as Partial<CommentConfig['captcha']>;
  const avatar = (parsed.avatar ?? {}) as Partial<CommentConfig['avatar']>;

  return {
    allowAnonymous: bool(parsed.allowAnonymous, DEFAULT_COMMENT_CONFIG.allowAnonymous),
    pageSize: clampInt(parsed.pageSize, 1, 100, DEFAULT_COMMENT_CONFIG.pageSize),
    replyPageSize: clampInt(parsed.replyPageSize, 1, 100, DEFAULT_COMMENT_CONFIG.replyPageSize),
    loadReplies: bool(parsed.loadReplies, DEFAULT_COMMENT_CONFIG.loadReplies),
    preloadReplyCount: clampInt(
      parsed.preloadReplyCount,
      0,
      100,
      DEFAULT_COMMENT_CONFIG.preloadReplyCount
    ),
    showUa: bool(parsed.showUa, DEFAULT_COMMENT_CONFIG.showUa),
    showIpLocation: bool(parsed.showIpLocation, DEFAULT_COMMENT_CONFIG.showIpLocation),
    allowNotificationToggle: bool(
      parsed.allowNotificationToggle,
      DEFAULT_COMMENT_CONFIG.allowNotificationToggle
    ),
    notifyEnabled: bool(parsed.notifyEnabled, DEFAULT_COMMENT_CONFIG.notifyEnabled),
    notifyAdminNew: bool(parsed.notifyAdminNew, DEFAULT_COMMENT_CONFIG.notifyAdminNew),
    notifyPostAuthor: bool(parsed.notifyPostAuthor, DEFAULT_COMMENT_CONFIG.notifyPostAuthor),
    notifyReply: bool(parsed.notifyReply, DEFAULT_COMMENT_CONFIG.notifyReply),
    notifyApproved: bool(parsed.notifyApproved, DEFAULT_COMMENT_CONFIG.notifyApproved),
    enablePrivate: bool(parsed.enablePrivate, DEFAULT_COMMENT_CONFIG.enablePrivate),
    showPrivateBadge: bool(parsed.showPrivateBadge, DEFAULT_COMMENT_CONFIG.showPrivateBadge),
    enableEmoji: bool(parsed.enableEmoji, DEFAULT_COMMENT_CONFIG.enableEmoji),
    enableSse: bool(parsed.enableSse, DEFAULT_COMMENT_CONFIG.enableSse),
    enableUpload: bool(parsed.enableUpload, DEFAULT_COMMENT_CONFIG.enableUpload),
    uploadAnonymous: bool(parsed.uploadAnonymous, DEFAULT_COMMENT_CONFIG.uploadAnonymous),
    uploadMaxSize: clampInt(parsed.uploadMaxSize, 1, 100, DEFAULT_COMMENT_CONFIG.uploadMaxSize),
    placeholder: typeof parsed.placeholder === 'string' ? parsed.placeholder.slice(0, 120) : '',
    captcha: {
      enable: bool(captcha.enable, DEFAULT_COMMENT_CONFIG.captcha.enable),
      audience:
        captcha.audience === 'ALL' || captcha.audience === 'ROLES' || captcha.audience === 'ANONYMOUS'
          ? captcha.audience
          : DEFAULT_COMMENT_CONFIG.captcha.audience,
      roles: Array.isArray(captcha.roles)
        ? captcha.roles.filter((r): r is string => typeof r === 'string').slice(0, 30)
        : [],
      includeAnonymous: bool(captcha.includeAnonymous, DEFAULT_COMMENT_CONFIG.captcha.includeAnonymous),
      type:
        captcha.type === 'ARITHMETIC' || captcha.type === 'TURNSTILE' || captcha.type === 'ALPHANUMERIC'
          ? captcha.type
          : DEFAULT_COMMENT_CONFIG.captcha.type,
      length: clampInt(captcha.length, 3, 8, DEFAULT_COMMENT_CONFIG.captcha.length),
      ignoreCase: bool(captcha.ignoreCase, DEFAULT_COMMENT_CONFIG.captcha.ignoreCase),
      arithmeticRange: clampInt(captcha.arithmeticRange, 10, 1000, DEFAULT_COMMENT_CONFIG.captcha.arithmeticRange),
      turnstileSiteKey:
        typeof captcha.turnstileSiteKey === 'string' ? captcha.turnstileSiteKey.slice(0, 200) : '',
      turnstileSecret:
        typeof captcha.turnstileSecret === 'string' ? captcha.turnstileSecret.slice(0, 300) : '',
    },
    avatar: {
      enable: bool(avatar.enable, DEFAULT_COMMENT_CONFIG.avatar.enable),
      provider: avatar.provider === 'custom' ? 'custom' : 'gravatar',
      mirror: typeof avatar.mirror === 'string' ? avatar.mirror.slice(0, 300) : '',
      params: typeof avatar.params === 'string' ? avatar.params.slice(0, 300) : '',
      policy:
        avatar.policy === 'allUser' || avatar.policy === 'noAvatarUser'
          ? avatar.policy
          : 'anonymousUser',
      qqAvatar: bool(avatar.qqAvatar, DEFAULT_COMMENT_CONFIG.avatar.qqAvatar),
    },
  };
}

/** 读取当前站点评论配置；验证码的形态与密钥统一取「安全验证」设置 */
export async function getCommentConfig(): Promise<CommentConfig> {
  const site = await getSiteSetting();
  const config = normalizeCommentConfig(site.commentConfig);
  const captcha = await getCaptchaConfig();
  config.captcha = {
    ...config.captcha,
    // 是否验证由「总开关 + 完成配置 + 评论场景开关」决定，未配置或总开关关闭时直接放行
    enable: Boolean(site.captchaEnabled && isCaptchaConfigured(site) && site.commentCaptchaEnabled),
    type: captcha.type,
    length: captcha.length,
    ignoreCase: !captcha.caseSensitive,
    arithmeticRange: captcha.arithmeticRange,
    turnstileSiteKey: captcha.siteKey,
    turnstileSecret: captcha.secret,
  };
  return config;
}

type Viewer = Pick<Session['user'], 'id' | 'roles' | 'permissions'> | null | undefined;

/** 当前访问者是否命中验证码要求 */
export function isCaptchaRequired(config: CommentConfig, viewer: Viewer): boolean {
  const c = config.captcha;
  if (!c.enable) return false;
  const loggedIn = Boolean(viewer?.id);
  if (!loggedIn) {
    if (c.audience === 'ROLES') return c.includeAnonymous;
    return true;
  }
  if (c.audience === 'ALL') return true;
  if (c.audience === 'ANONYMOUS') return false;
  const roles = Array.isArray(viewer?.roles) ? viewer!.roles : [];
  return c.roles.some((role) => roles.includes(role));
}

/** 当前访问者是否允许上传评论图片 */
export function canUploadCommentImage(config: CommentConfig, viewer: Viewer): boolean {
  if (!config.enableUpload) return false;
  if (viewer?.id) return true;
  return config.uploadAnonymous;
}

/** 全站评论总开关（站点设置 commentsEnabled，未配置时按开启处理） */
export async function isCommentsEnabled(): Promise<boolean> {
  const site = await getSiteSetting();
  return site.commentsEnabled !== false;
}

/** 生成前端可见配置 */
export function buildPublicCommentConfig(
  config: CommentConfig,
  viewer: Viewer,
  commentsEnabled = true
): PublicCommentConfig {
  return {
    commentsEnabled,
    allowAnonymous: config.allowAnonymous,
    pageSize: config.pageSize,
    replyPageSize: config.replyPageSize,
    loadReplies: config.loadReplies,
    preloadReplyCount: config.preloadReplyCount,
    showUa: config.showUa,
    showIpLocation: config.showIpLocation,
    allowNotificationToggle: config.allowNotificationToggle,
    enablePrivate: config.enablePrivate,
    showPrivateBadge: config.showPrivateBadge,
    enableEmoji: config.enableEmoji,
    enableSse: config.enableSse,
    enableUpload: config.enableUpload,
    canUpload: canUploadCommentImage(config, viewer),
    uploadMaxSize: config.uploadMaxSize,
    placeholder: config.placeholder,
    captcha: {
      required: isCaptchaRequired(config, viewer),
      type: config.captcha.type,
      length: config.captcha.length,
      ignoreCase: config.captcha.ignoreCase,
      arithmeticRange: config.captcha.arithmeticRange,
      turnstileSiteKey: config.captcha.turnstileSiteKey,
    },
  };
}

/** 后台设置页读取：抹掉密钥，仅暴露是否已配置 */
export function maskCommentConfig(
  config: CommentConfig
): CommentConfig & { captcha: CommentConfig['captcha'] & { hasTurnstileSecret: boolean } } {
  return {
    ...config,
    captcha: {
      ...config.captcha,
      turnstileSecret: '',
      hasTurnstileSecret: Boolean(config.captcha.turnstileSecret),
    },
  };
}
