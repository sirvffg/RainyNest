// lib/passkey.ts — 通行密钥（WebAuthn / Passkey）公共配置、挑战签名与一次性校验
import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AuthenticatorTransportFuture } from '@simplewebauthn/types';

const SECRET = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'rainynest-passkey';
export const PASSKEY_CHALLENGE_COOKIE = 'rn_passkey_challenge';
export const PASSKEY_CHALLENGE_TTL_SECONDS = 5 * 60;

export type PasskeyChallengeType = 'registration' | 'authentication';

export interface PasskeyChallengePayload {
  challenge: string;
  type: PasskeyChallengeType;
  userId?: string;
  exp: number;
}

export interface WebAuthnContext {
  rpID: string;
  origin: string;
}

function sign(payload: string): string {
  return createHmac('sha256', SECRET).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** 把挑战信息签名后作为 Cookie 值 */
export function encodePasskeyChallenge(payload: PasskeyChallengePayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body)}`;
}

/** 校验签名与有效期并解析挑战信息 */
export function decodePasskeyChallenge(raw?: string | null): PasskeyChallengePayload | null {
  if (!raw) return null;
  const idx = raw.lastIndexOf('.');
  if (idx <= 0) return null;
  const body = raw.slice(0, idx);
  const sig = raw.slice(idx + 1);
  if (!safeEqual(sig, sign(body))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as PasskeyChallengePayload;
    if (!payload?.challenge || !payload?.exp || payload.exp < Date.now()) return null;
    if (payload.type !== 'registration' && payload.type !== 'authentication') return null;
    return payload;
  } catch {
    return null;
  }
}

// 进程内记录已使用的挑战 防止同一挑战被重复提交
const usedChallenges = new Map<string, number>();

/** 标记挑战已使用；重复使用返回 false */
export function consumePasskeyChallenge(challenge: string): boolean {
  const now = Date.now();
  for (const [key, exp] of usedChallenges) {
    if (exp < now) usedChallenges.delete(key);
  }
  if (usedChallenges.has(challenge)) return false;
  usedChallenges.set(challenge, now + PASSKEY_CHALLENGE_TTL_SECONDS * 1000);
  return true;
}

/** 挑战 Cookie 公共选项 */
export function passkeyCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: PASSKEY_CHALLENGE_TTL_SECONDS,
    secure: process.env.NODE_ENV === 'production',
  };
}

/** 从请求头解析当前站点的 Origin 与 RP ID */
export function resolveWebAuthnContext(
  getHeader: (name: string) => string | null | undefined
): WebAuthnContext {
  const host = ((getHeader('x-forwarded-host') || getHeader('host') || 'localhost').split(',')[0] || 'localhost').trim();
  const proto = ((getHeader('x-forwarded-proto') || 'http').split(',')[0] || 'http').trim();
  const originHeader = getHeader('origin')?.trim();
  const origin = originHeader || `${proto}://${host}`;
  let rpID = host.replace(/:\d+$/, '');
  try {
    rpID = new URL(origin).hostname || rpID;
  } catch {
    /* 保留 host 推导值 */
  }
  return { rpID, origin };
}

/** 解析凭证 transports JSON */
export function parseTransports(raw?: string | null): AuthenticatorTransportFuture[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed.filter((item) => typeof item === 'string') as AuthenticatorTransportFuture[])
      : [];
  } catch {
    return [];
  }
}

/** 根据 UA 生成默认通行密钥名称 */
export function describePasskeyDevice(userAgent?: string | null): string {
  const ua = userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'Apple 设备通行密钥';
  if (/Android/i.test(ua)) return 'Android 设备通行密钥';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac 通行密钥';
  if (/Windows/i.test(ua)) return 'Windows 通行密钥';
  if (/Linux/i.test(ua)) return 'Linux 通行密钥';
  return '通行密钥';
}
