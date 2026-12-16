// lib/comment/avatar.ts — 评论头像解析（站内头像优先，可按策略回退 Gravatar / 自定义服务）
import 'server-only';
import { createHash } from 'node:crypto';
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
  if (!config.enable) return own;

  const useProvider =
    config.policy === 'allUser'
      ? true
      : config.policy === 'anonymousUser'
        ? opts.isGuest
        : !own;

  if (!useProvider) return own;
  if (!opts.email) return own;
  return buildProviderUrl(config, opts.email) || own;
}
