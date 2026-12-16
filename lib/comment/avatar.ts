// lib/comment/avatar.ts — 评论头像解析（站内头像优先，可按策略回退 Gravatar / 自定义服务）
import 'server-only';
import { createHash } from 'node:crypto';
import { buildQqAvatarPath } from './qq-avatar';
import type { CommentAvatarConfig } from './types';

function md5(input: string): string {
  return createHash('md5').update(input.trim().toLowerCase()).digest('hex');
}

function buildProviderUrl(config: CommentAvatarConfig, seed: string): string | null {
  const base = config.mirror.trim();
  if (config.provider === 'gravatar') {
    // 默认走国内可访问的 Cravatar 镜像，Gravatar 官方域名在境内通常无法加载
    const root = (base || 'https://cravatar.cn').replace(/\/+$/, '');
    return `${root}/avatar/${md5(seed)}?d=identicon&s=96`;
  }
  const hash = md5(seed);
  if (!base) return null;
  const template = (config.params || '').trim().replace(/^[?&]+/, '');
  if (template) {
    // 参数模板按接口实际参数名拼接，如 email={seed} 或 qq={seed}
    const joiner = base.includes('?') ? '&' : '?';
    return `${base}${joiner}${template}`
      .replaceAll('{hash}', hash)
      .replaceAll('{seed}', encodeURIComponent(seed));
  }
  if (base.includes('{hash}')) return base.replaceAll('{hash}', hash);
  if (base.includes('{seed}')) return base.replaceAll('{seed}', encodeURIComponent(seed));
  const joiner = base.includes('?') ? '&' : '?';
  return `${base}${joiner}_avatar=${hash}`;
}

/**
 * QQ 邮箱头像：邮箱本地部分必须是 QQ 号，返回站内代理地址（不暴露 QQ 号）。
 * 支持 qq.com / vip.qq.com / foxmail.com 数字邮箱，非 QQ 号返回 null。
 */
export function qqAvatarFromEmail(email: string | null | undefined): string | null {
  const match = (email || '').trim().match(/^(\d{5,12})@(?:qq|vip\.qq|foxmail)\.com$/i);
  if (!match) return null;
  return buildQqAvatarPath(match[1]);
}

/**
 * 解析评论展示头像。
 * @param config 头像配置
 * @param opts.avatar 站内用户头像
 * @param opts.email 用于 Gravatar 的邮箱（不对外暴露）
 * @param opts.isGuest 是否匿名访客
 */
export function resolveCommentAvatar(
  config: CommentAvatarConfig,
  opts: { avatar?: string | null; email?: string | null; isGuest: boolean }
): string | null {
  const own = opts.avatar?.trim() || null;
  const email = opts.email?.trim() || '';

  // QQ 邮箱头像：独立开关，仅在未设置站内头像时生效（注册用户与匿名访客都适用）
  if (config.qqAvatar && email && !own) {
    const qq = qqAvatarFromEmail(email);
    if (qq) return qq;
  }

  if (!config.enable) return own;

  const useProvider =
    config.policy === 'allUser'
      ? true
      : config.policy === 'anonymousUser'
        ? opts.isGuest
        : !own;

  if (!useProvider) return own;
  if (!email) return own;
  return buildProviderUrl(config, email) || own;
}
