// lib/link/verify.ts — 友链可达性检测与反链检测
import 'server-only';
import { safeFetch } from './safe-fetch';
import { isHttpUrl } from './url';

export type CheckState = 'ACCESSIBLE' | 'INACCESSIBLE';
export type BacklinkState = 'NOT_CONFIGURED' | 'FOUND' | 'MISSING' | 'FAILED';

export interface LinkCheckResult {
  /** 本次是否真的做了可达性检测（关闭「检测站点可达性」时为 false） */
  reachableChecked: boolean;
  checkState: CheckState | null;
  statusCode: number | null;
  finalUrl: string | null;
  error: string | null;
  /** 可达性检测耗时（毫秒），未检测为 null */
  reachDurationMs: number | null;
  backlinkState: BacklinkState;
  backlinkMatchedUrl: string | null;
  /** 实际抓取的反链页地址（未配置时为 null） */
  backlinkScanUrl: string | null;
  /** 反链页 HTTP 状态码 */
  backlinkStatusCode: number | null;
  /** 反链页里解析到的链接总数 */
  backlinkLinkCount: number;
  /** 反链页抓取 / 解析失败原因 */
  backlinkError: string | null;
}

export function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}

/**
 * 反链比对用的本站地址：优先「反链比对地址」，留空用站点地址。
 * 本地开发时站点地址是 localhost，对方页面永远不可能链接它，需要在后台单独填线上域名。
 */
export function resolveBacklinkSiteUrl(site: { url: string; linkBacklinkSiteUrl?: string | null }): string {
  return site.linkBacklinkSiteUrl?.trim() || site.url;
}

export function extractHrefs(html: string): string[] {
  const out: string[] = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) out.push(match[1]);
  return out;
}

/** 检测单个友链：先判可达性（可由开关关闭），再按需检测反链 */
export async function checkLink(
  url: string,
  options: {
    backlinkScanUrl?: string | null;
    siteUrl?: string | null;
    /** 是否检测站点可达性（后台「检测站点可达性」开关） */
    checkReachable?: boolean;
  } = {}
): Promise<LinkCheckResult> {
  const result: LinkCheckResult = {
    reachableChecked: false,
    checkState: null,
    statusCode: null,
    finalUrl: null,
    error: null,
    reachDurationMs: null,
    backlinkState: 'NOT_CONFIGURED',
    backlinkMatchedUrl: null,
    backlinkScanUrl: null,
    backlinkStatusCode: null,
    backlinkLinkCount: 0,
    backlinkError: null,
  };

  if (options.checkReachable !== false) {
    result.reachableChecked = true;
    result.checkState = 'INACCESSIBLE';
    const startedAt = Date.now();
    try {
      const response = await safeFetch(url, { maxBytes: 64 * 1024, timeoutMs: 12000 });
      result.reachDurationMs = Date.now() - startedAt;
      result.statusCode = response.status;
      result.finalUrl = response.url;
      if (response.status >= 400) {
        result.error = `HTTP ${response.status}`;
      } else {
        result.checkState = 'ACCESSIBLE';
      }
    } catch (err) {
      result.reachDurationMs = Date.now() - startedAt;
      result.error = (err as Error).message.slice(0, 300);
    }
  }

  const scanUrl = options.backlinkScanUrl?.trim();
  const siteUrl = options.siteUrl?.trim();
  if (!scanUrl) {
    return result;
  }
  result.backlinkScanUrl = scanUrl;
  if (!isHttpUrl(scanUrl)) {
    result.backlinkState = 'FAILED';
    result.backlinkError = '扫描页地址不是 http(s) 地址';
    return result;
  }

  try {
    const page = await safeFetch(scanUrl, { maxBytes: 512 * 1024, timeoutMs: 8000 });
    result.backlinkStatusCode = page.status;
    const hrefs = extractHrefs(page.body);
    result.backlinkLinkCount = hrefs.length;
    const targetHost = siteUrl && isHttpUrl(siteUrl) ? stripWww(new URL(siteUrl).host) : null;
    const matched = hrefs
      .map((href) => {
        try {
          return new URL(href, page.url);
        } catch {
          return null;
        }
      })
      .find((candidate) => candidate && targetHost && stripWww(candidate.host) === targetHost);

    if (matched) {
      result.backlinkState = 'FOUND';
      result.backlinkMatchedUrl = matched.toString();
    } else {
      result.backlinkState = 'MISSING';
    }
  } catch (err) {
    result.backlinkState = 'FAILED';
    result.backlinkError = (err as Error).message.slice(0, 300);
    result.error = result.error ?? result.backlinkError;
  }

  return result;
}
