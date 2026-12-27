// lib/analytics/referer.ts — 访问来源归一化（按域名归并，排除站内跳转）
// 原始 referer 是完整 URL，直接分组会把同一站点拆成几十条；统计只看域名。
export function refererHost(referer: string | null | undefined): string | null {
  if (!referer) return null;
  try {
    const host = new URL(referer).hostname.toLowerCase().replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}
