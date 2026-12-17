// lib/link/email-code.ts — 友链申请联系方式邮箱验证码（签名 Cookie，无服务端会话）
// 验证码以签名 token 存在 Cookie 里，服务端不落库；token 绑定邮箱与 6 位码，5 分钟过期。
import 'server-only';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

const SECRET = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'rainynest-link-email';

export const LINK_EMAIL_COOKIE = 'rn_link_email';
export const LINK_EMAIL_TTL_SECONDS = 5 * 60;
const TTL_MS = LINK_EMAIL_TTL_SECONDS * 1000;

function sign(payload: string): string {
  return createHmac('sha256', SECRET).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** 生成 6 位验证码与配套 token */
export function issueEmailCode(email: string): { code: string; token: string } {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const payload = Buffer.from(
    JSON.stringify({ e: email.trim().toLowerCase(), c: code, exp: Date.now() + TTL_MS })
  ).toString('base64url');
  return { code, token: `${payload}.${sign(payload)}` };
}

/** 校验邮箱验证码；返回错误文案或 null */
export function verifyEmailCode(
  token: string | undefined,
  email: string,
  code: string | undefined
): string | null {
  if (!token) return '请先获取邮箱验证码';
  const [payload, signature] = token.split('.');
  if (!payload || !signature || !safeEqual(sign(payload), signature)) {
    return '邮箱验证码已过期 请重新获取';
  }
  let data: { e?: string; c?: string; exp?: number };
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return '邮箱验证码已过期 请重新获取';
  }
  if (!data.exp || data.exp < Date.now()) return '邮箱验证码已过期 请重新获取';
  if ((data.e ?? '') !== email.trim().toLowerCase()) return '邮箱与验证码不匹配 请重新获取';
  if (!code || code.trim() !== (data.c ?? '')) return '邮箱验证码不正确';
  return null;
}
