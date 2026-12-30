// lib/guestbook/index.ts — 留言板服务端工具（独立于评论系统，不复用 Comment 数据与接口）
import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import type { SiteSetting } from '@prisma/client';

/** 匿名留言者身份 cookie：仅用于删除自己的留言，与评论系统互不影响 */
export const GUESTBOOK_GUEST_COOKIE = 'rn_guestbook_guest';

const GUEST_ID_RE = /^[a-f0-9]{32}$/;

export const GUESTBOOK_MAX_CONTENT = 2000;

export function newGuestbookGuestId(): string {
  return randomBytes(16).toString('hex');
}

export function isValidGuestbookGuestId(value: string | null | undefined): boolean {
  return GUEST_ID_RE.test((value || '').trim());
}

/** 入库只存哈希，数据库泄露也无法冒充访客 */
export function hashGuestbookGuestId(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function readGuestbookGuestHash(value: string | null | undefined): string | null {
  const raw = (value || '').trim();
  if (!GUEST_ID_RE.test(raw)) return null;
  return hashGuestbookGuestId(raw);
}

/** 站点链接规范化：只接受 http/https，留空返回 null */
export function normalizeGuestbookWebsite(value: string | null | undefined): string | null {
  const raw = (value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** 全站留言板开关 */
export function isGuestbookEnabled(site: SiteSetting): boolean {
  return site.guestbookEnabled !== false;
}
