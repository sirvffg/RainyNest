// lib/link/url.ts — 友链 URL 校验与规范化（去重、排序、抓取共用）
export const MAX_URL_LENGTH = 2048;

/** 是否为绝对 http(s) 地址 */
export function isHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 去掉末尾斜杠、锚点与常见跟踪参数，用于判断「同一个站点」 */
export function canonicalUrlKey(raw: string | null | undefined): string | null {
  if (!isHttpUrl(raw)) return null;
  const url = new URL((raw as string).trim());
  url.hash = '';
  const drop = [...url.searchParams.keys()].filter((key) =>
    /^(utm_|spm$|from$|ref$|source$)/i.test(key)
  );
  drop.forEach((key) => url.searchParams.delete(key));
  const path = url.pathname.replace(/\/+$/, '');
  const search = url.searchParams.toString();
  return `${url.protocol}//${url.host}${path}${search ? `?${search}` : ''}`.toLowerCase();
}

/** 只允许 http(s) 且长度受控，返回裁剪后的地址或 null */
export function normalizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_URL_LENGTH) return null;
  if (!isHttpUrl(value)) return null;
  return value;
}
