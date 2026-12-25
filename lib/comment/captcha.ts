// lib/comment/captcha.ts — 图形/算术验证码（签名 Cookie 存储，无服务端会话）与 Turnstile 校验
import 'server-only';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { CommentCaptchaType } from './types';

const SECRET = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'rainynest-comment-captcha';
export const CAPTCHA_COOKIE = 'rn_comment_captcha';
export const CAPTCHA_TTL_MS = 5 * 60 * 1000;

const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function sign(payload: string): string {
  return createHmac('sha256', SECRET).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += ALNUM[randomInt(0, ALNUM.length)];
  return out;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 生成验证码 SVG 与标准答案 */
export function createCaptcha(
  type: CommentCaptchaType,
  length: number,
  arithmeticRange: number
): { svg: string; answer: string } {
  let text = '';
  let answer = '';

  if (type === 'ARITHMETIC') {
    const max = Math.max(10, arithmeticRange);
    const a = randomInt(1, max);
    const b = randomInt(1, max);
    const plus = randomInt(0, 2) === 0;
    if (plus) {
      text = `${a} + ${b} = ?`;
      answer = String(a + b);
    } else {
      const big = Math.max(a, b);
      const small = Math.min(a, b);
      text = `${big} - ${small} = ?`;
      answer = String(big - small);
    }
  } else {
    text = randomCode(Math.min(8, Math.max(3, length)));
    answer = text;
  }

  const chars = [...text];
  const width = 140;
  const height = 44;
  const spacing = Math.min(22, (width - 24) / Math.max(1, chars.length));
  const startX = (width - spacing * (chars.length - 1)) / 2;

  const glyphs = chars
    .map((ch, i) => {
      const x = startX + i * spacing;
      const y = 28 + randomInt(-3, 4);
      const rotate = randomInt(-18, 19);
      const size = 20 + randomInt(0, 4);
      return `<text x="${x.toFixed(1)}" y="${y}" font-family="Arial,Helvetica,sans-serif" font-size="${size}" font-weight="700" fill="#1e293b" text-anchor="middle" transform="rotate(${rotate} ${x.toFixed(1)} ${y})">${escapeXml(ch)}</text>`;
    })
    .join('');

  const noise = Array.from({ length: 5 })
    .map(() => {
      const x1 = randomInt(0, width);
      const y1 = randomInt(0, height);
      const x2 = randomInt(0, width);
      const y2 = randomInt(0, height);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#93c5fd" stroke-width="1" opacity="0.55"/>`;
    })
    .join('');

  const dots = Array.from({ length: 18 })
    .map(() => `<circle cx="${randomInt(2, width - 2)}" cy="${randomInt(2, height - 2)}" r="1" fill="#bfdbfe"/>`)
    .join('');

  return {
    answer,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="验证码"><rect width="100%" height="100%" rx="6" fill="#f1f5f9"/>${noise}${dots}${glyphs}</svg>`,
  };
}

/** 把答案写入签名 token（Cookie 值）；绑定场景并带一次性随机标识 */
export function signCaptchaToken(
  type: CommentCaptchaType,
  answer: string,
  scene = 'comment'
): string {
  const payload = Buffer.from(
    JSON.stringify({
      t: type,
      a: answer,
      s: scene,
      n: randomBytes(12).toString('base64url'),
      exp: Date.now() + CAPTCHA_TTL_MS,
    })
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

// 进程内记录已成功消费的验证码随机标识（一次性使用，防止同一答案重复提交）
const usedCaptchaTokens = new Map<string, number>();

function pruneUsedCaptchaTokens(now: number) {
  for (const [nonce, exp] of usedCaptchaTokens) {
    if (exp <= now) usedCaptchaTokens.delete(nonce);
  }
}

/** 校验用户输入与 Cookie token；返回错误文案或 null */
export function verifyCaptchaToken(
  token: string | undefined,
  type: CommentCaptchaType,
  input: string,
  ignoreCase: boolean,
  expectedScene = 'comment'
): string | null {
  if (!token) return '验证码已过期 请刷新后重试';
  const [payload, signature] = token.split('.');
  if (!payload || !signature || !safeEqual(sign(payload), signature)) {
    return '验证码已过期 请刷新后重试';
  }
  let data: { t?: string; a?: string; exp?: number; s?: string; n?: string };
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return '验证码已过期 请刷新后重试';
  }
  if (!data.exp || data.exp < Date.now()) return '验证码已过期 请刷新后重试';
  if (data.t !== type) return '验证码已失效 请刷新后重试';
  // 场景绑定：不同业务场景签发的 token 不能互相通用
  if ((data.s || '') !== expectedScene) return '验证码已失效 请刷新后重试';
  if (!data.n) return '验证码已失效 请刷新后重试';
  const now = Date.now();
  pruneUsedCaptchaTokens(now);
  if (usedCaptchaTokens.has(data.n)) return '验证码已失效 请刷新后重试';
  if (data.exp < now) return '验证码已过期 请刷新后重试';
  const raw = String(data.a ?? '');
  const expected = ignoreCase ? raw.toLowerCase() : raw;
  const actual = ignoreCase ? input.trim().toLowerCase() : input.trim();
  if (!actual || actual !== expected) return '验证码不正确';
  usedCaptchaTokens.set(data.n, data.exp);
  return null;
}

/** Cloudflare Turnstile 服务端校验 */
export async function verifyTurnstile(
  secret: string,
  token: string,
  remoteIp?: string
): Promise<boolean> {
  if (!secret || !token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp) body.set('remoteip', remoteIp);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      cache: 'no-store',
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
