// lib/link/sms-code.ts — 友链申请联系方式短信验证码（签名 Cookie，无服务端会话）
// token 绑定手机号与 6 位验证码，5 分钟过期，服务端不落库
import 'server-only';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { normalizePhone } from '@/lib/sms';

const SECRET = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'rainynest-link-sms';

export const LINK_SMS_COOKIE = 'rn_link_sms';
export const LINK_SMS_TTL_SECONDS = 5 * 60;
const TTL_MS = LINK_SMS_TTL_SECONDS * 1000;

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
export function issueSmsCode(phone: string): { code: string; token: string } {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const normalized = normalizePhone(phone) ?? phone.trim();
  const payload = Buffer.from(
    JSON.stringify({ p: normalized, c: code, exp: Date.now() + TTL_MS })
  ).toString('base64url');
  return { code, token: `${payload}.${sign(payload)}` };
}

/** 校验短信验证码；返回错误文案或 null */
export function verifySmsCode(
  token: string | undefined,
  phone: string,
  code: string | undefined
): string | null {
  if (!token) return '请先获取短信验证码';
  const [payload, signature] = token.split('.');
  if (!payload || !signature || !safeEqual(sign(payload), signature)) {
    return '短信验证码已过期 请重新获取';
  }
  let data: { p?: string; c?: string; exp?: number };
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return '短信验证码已过期 请重新获取';
  }
  if (!data.exp || data.exp < Date.now()) return '短信验证码已过期 请重新获取';
  const normalized = normalizePhone(phone) ?? phone.trim();
  if ((data.p ?? '') !== normalized) return '手机号与验证码不匹配 请重新获取';
  if (!code || code.trim() !== (data.c ?? '')) return '短信验证码不正确';
  return null;
}
