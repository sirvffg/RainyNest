// lib/comment/guest.ts — 匿名评论者身份（Server-only）
// 用随机 guestId 当作访客的「能力凭证」：存 cookie，数据库只存 SHA-256，
// 即使数据泄露也无法据此冒充访客编辑评论。
import 'server-only';
import { createHash, randomBytes } from 'node:crypto';

export const GUEST_COOKIE = 'rn_comment_guest';
const GUEST_ID_RE = /^[a-f0-9]{32}$/;

export function newGuestId(): string {
  return randomBytes(16).toString('hex');
}

export function hashGuestId(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/** 校验 cookie 里的原始 id 并返回入库用的哈希值；非法值返回 null */
export function readGuestHash(value: string | undefined | null): string | null {
  const raw = (value || '').trim();
  if (!GUEST_ID_RE.test(raw)) return null;
  return hashGuestId(raw);
}

/** 是否为合法的 guestId 原文（32 位小写十六进制） */
export function isValidGuestId(value: string | null | undefined): boolean {
  return GUEST_ID_RE.test((value || '').trim());
}
