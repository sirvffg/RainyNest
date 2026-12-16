// lib/comment/qq-avatar.ts — QQ 头像地址加密（Server-only）
// QQ 头像接口必须带 QQ 号，直接拼到 URL 会把 QQ 号暴露在页面 DOM 与网络请求里，
// 所以这里把 QQ 号加密成不可读的 token，由 /api/comments/avatar/qq 代理取图。
import 'server-only';
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';

const SECRET = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'rainynest-qq-avatar';

// 固定密钥与 IV：同一 QQ 号每次得到相同 token，浏览器缓存才能命中
function key(): Buffer {
  return createHash('sha256').update(`qq-avatar:${SECRET}`).digest();
}

function iv(): Buffer {
  return createHash('sha256').update(`qq-avatar-iv:${SECRET}`).digest().subarray(0, 16);
}

export function encodeQqToken(qq: string): string {
  const cipher = createCipheriv('aes-256-cbc', key(), iv());
  const data = Buffer.concat([cipher.update(qq, 'utf8'), cipher.final()]);
  return data.toString('base64url');
}

export function decodeQqToken(token: string): string | null {
  if (!token || token.length > 64) return null;
  try {
    const decipher = createDecipheriv('aes-256-cbc', key(), iv());
    const data = Buffer.concat([
      decipher.update(Buffer.from(token, 'base64url')),
      decipher.final(),
    ]);
    const qq = data.toString('utf8');
    return /^\d{5,12}$/.test(qq) ? qq : null;
  } catch {
    return null;
  }
}

/** 站内代理地址：浏览器只看到密文 token，看不到 QQ 号 */
export function buildQqAvatarPath(qq: string): string {
  return `/api/comments/avatar/qq?t=${encodeQqToken(qq)}`;
}
