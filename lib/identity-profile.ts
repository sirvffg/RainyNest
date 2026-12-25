// lib/identity-profile.ts — 第三方 / LDAP 登录资料快照序列化
// 保留平台返回的完整资料（昵称、头像、unionid、性别、地区、原始用户信息等），
// 凭证类字段（access_token / refresh_token / id_token / session_key 等）不落库，避免令牌泄露

const SECRET_KEYS = new Set([
  'access_token',
  'accessToken',
  'refresh_token',
  'refreshToken',
  'id_token',
  'idToken',
  'session_key',
  'sessionKey',
  'app_access_token',
  'tenant_access_token',
  'suite_access_token',
  'user_access_token',
  'corp_access_token',
]);

const MAX_SNAPSHOT_LENGTH = 120_000;

/** 生成可入库的资料 JSON：剔除令牌字段并限制最大长度 */
export function serializeProfileSnapshot(data: unknown): string | null {
  if (data === undefined || data === null) return null;
  try {
    const json = JSON.stringify(data, (key, value) => {
      if (key && SECRET_KEYS.has(key)) return undefined;
      return value;
    });
    if (!json || json === 'null') return null;
    if (json.length > MAX_SNAPSHOT_LENGTH) {
      return JSON.stringify({ truncated: true, note: '资料内容过长已截断', preview: json.slice(0, MAX_SNAPSHOT_LENGTH) });
    }
    return json;
  } catch {
    return null;
  }
}

/** 解析已保存的资料 JSON 供后台 / 个人中心读取 */
export function parseProfileSnapshot(raw?: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
