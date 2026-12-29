// lib/ban-identity.ts — 封禁页专用身份凭证
// 被封 IP / 账号无法走正常登录（登录页与登录接口都被拦截），
// 这里签发一个只用于申诉页识别身份的短时 Cookie：不建立站点会话、不授予任何权限
import 'server-only';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 封禁页身份 Cookie：值与站点会话完全独立，仅 /banned 与申诉接口读取 */
export const IDENTITY_COOKIE = 'rn_ban_identity';

/** 封禁页通行凭证：只有真正打开过申诉页才会签发，登录接口凭它放行 */
export const GATE_COOKIE = 'rn_ban_gate';

/** 有效期 2 小时：足够看完申诉进度，过期需重新验证密码 */
const TTL_MS = 2 * 60 * 60 * 1000;

/** 通行凭证有效期 30 分钟：进入申诉页即刷新，避免长时间停留后登录被拒 */
const GATE_TTL_MS = 30 * 60 * 1000;

// 未配置密钥时用进程级随机值兜底：宁可重启后凭证失效，也不能用固定字符串让人伪造身份 Cookie
const SECRET =
  process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || randomBytes(32).toString('hex');

function sign(payload: string): string {
  return createHmac('sha256', SECRET).update(payload).digest('base64url');
}

/** 签发身份凭证：userId.expires.signature */
export function issueIdentityToken(userId: string): string {
  const payload = `${userId}.${Date.now() + TTL_MS}`;
  return `${payload}.${sign(payload)}`;
}

/** 校验身份凭证，返回 userId；签名不符 / 过期一律为 null */
export function verifyIdentityToken(token: string | null | undefined): string | null {
  const parts = (token || '').split('.');
  if (parts.length !== 3) return null;
  const [userId, expires, signature] = parts;
  const expected = sign(`${userId}.${expires}`);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (!Number(expires) || Number(expires) < Date.now()) return null;
  return userId;
}

/** Cookie 属性：HttpOnly + 仅本站路径，前端脚本读不到 */
export const IDENTITY_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: Math.floor(TTL_MS / 1000),
};

/** 签发通行凭证：expires.nonce.signature */
export function issueGateToken(): string {
  const payload = `${Date.now() + GATE_TTL_MS}.${randomBytes(8).toString('hex')}`;
  return `${payload}.${sign(payload)}`;
}

/** 校验通行凭证：缺失 / 签名不符 / 过期一律为 false */
export function verifyGateToken(token: string | null | undefined): boolean {
  const parts = (token || '').split('.');
  if (parts.length !== 3) return false;
  const [expires, nonce, signature] = parts;
  const expected = sign(`${expires}.${nonce}`);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  return Boolean(Number(expires)) && Number(expires) >= Date.now();
}

/** 通行凭证 Cookie 属性：与身份 Cookie 一致，只服务登录接口 */
export const GATE_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: Math.floor(GATE_TTL_MS / 1000),
};
