// lib/avatar.ts — 用户头像解析：优先用户自己配置的头像 没有则取已绑定第三方账号的头像
import 'server-only';
import { db } from '@/lib/prisma';
import { parseProfileSnapshot } from '@/lib/identity-profile';

const AVATAR_KEYS = [
  'image',
  'avatar',
  'avatar_url',
  'avatarUrl',
  'headimgurl',
  'avatar_large',
  'profile_image_url',
  'figureurl_qq_2',
  'figureurl_qq_1',
  'portrait',
  'thumb_avatar',
];

/** 从 Identity.profileData 资料快照中取头像链接 */
export function extractAvatarFromSnapshot(raw?: string | null): string | null {
  const snapshot = parseProfileSnapshot(raw);
  if (!snapshot) return null;
  const nested =
    snapshot.profile && typeof snapshot.profile === 'object' && !Array.isArray(snapshot.profile)
      ? (snapshot.profile as Record<string, unknown>)
      : snapshot.userinfo && typeof snapshot.userinfo === 'object' && !Array.isArray(snapshot.userinfo)
        ? (snapshot.userinfo as Record<string, unknown>)
        : snapshot;
  for (const key of AVATAR_KEYS) {
    const value = nested[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

/** 多个绑定账号时的头像挑选顺序 */
const PROVIDER_PRIORITY = [
  'OAUTH2_WECHAT',
  'OAUTH2_QQ',
  'OAUTH2_WECHAT_MP',
  'OAUTH2_WECOM',
  'OAUTH2_WECOM_THIRD',
  'OAUTH2_DINGTALK',
  'OAUTH2_FEISHU',
  'OAUTH2_WEIBO',
  'OAUTH2_BAIDU',
  'OAUTH2_ALIYUN',
  'OAUTH2_GITHUB',
  'OAUTH2_GOOGLE',
];

function providerRank(provider: string): number {
  const index = PROVIDER_PRIORITY.indexOf(provider);
  return index === -1 ? PROVIDER_PRIORITY.length : index;
}

interface CachedAvatarRow {
  cached?: string | null;
  cachedAt: number;
}
const avatarCache = new Map<string, CachedAvatarRow>();
const CACHE_TTL = 60_000;

/** 清除某用户头像缓存：绑定 / 解绑第三方账号或修改头像后调用 */
export function invalidateUserAvatarCache(userId: string): void {
  avatarCache.delete(userId);
}

/**
 * 批量解析一组用户的头像：
 * 有自己配置头像的直接用 没有的取绑定第三方账号资料里的头像（多个时按固定优先级挑一个）
 */
export async function resolveUserAvatars(
  users: ReadonlyArray<{ id: string; avatar?: string | null }>
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  const missing: string[] = [];
  const now = Date.now();
  for (const user of users) {
    const own = (user.avatar || '').trim();
    if (own) {
      result.set(user.id, own);
      continue;
    }
    const cached = avatarCache.get(user.id);
    if (cached && now - cached.cachedAt < CACHE_TTL) {
      result.set(user.id, cached.cached ?? null);
    } else {
      missing.push(user.id);
    }
  }
  if (missing.length === 0) return result;

  try {
    const identities = await db.identity.findMany({
      where: { userId: { in: missing } },
      select: { userId: true, provider: true, profileData: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const best = new Map<string, { avatar: string; rank: number; createdAt: number }>();
    for (const identity of identities) {
      const avatar = extractAvatarFromSnapshot(identity.profileData);
      if (!avatar) continue;
      const rank = providerRank(identity.provider);
      const createdAt = identity.createdAt.getTime();
      const current = best.get(identity.userId);
      if (
        !current ||
        rank < current.rank ||
        (rank === current.rank && createdAt < current.createdAt)
      ) {
        best.set(identity.userId, { avatar, rank, createdAt });
      }
    }
    for (const userId of missing) {
      const avatar = best.get(userId)?.avatar ?? null;
      result.set(userId, avatar);
      avatarCache.set(userId, { cached: avatar, cachedAt: now });
    }
  } catch {
    for (const userId of missing) result.set(userId, null);
  }
  return result;
}

/** 解析单个用户的有效头像（无自己头像时回退绑定账号头像） */
export async function resolveUserAvatar(
  userId: string,
  explicitAvatar?: string | null
): Promise<string | null> {
  const map = await resolveUserAvatars([{ id: userId, avatar: explicitAvatar ?? null }]);
  return map.get(userId) ?? null;
}
