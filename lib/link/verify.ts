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
  backlinkState: BacklinkState;
  backlinkMatchedUrl: string | null;
}

export function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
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
    backlinkState: 'NOT_CONFIGURED',
    backlinkMatchedUrl: null,
  };

  if (options.checkReachable !== false) {
    result.reachableChecked = true;
    result.checkState = 'INACCESSIBLE';
    try {
      const response = await safeFetch(url, { maxBytes: 64 * 1024, timeoutMs: 12000 });
      result.statusCode = response.status;
      result.finalUrl = response.url;
      if (response.status >= 400) {
        result.error = `HTTP ${response.status}`;
      } else {
        result.checkState = 'ACCESSIBLE';
      }
    } catch (err) {
      result.error = (err as Error).message.slice(0, 300);
    }
  }

  const scanUrl = options.backlinkScanUrl?.trim();
  const siteUrl = options.siteUrl?.trim();
  if (!scanUrl) {
    return result;
  }
  if (!isHttpUrl(scanUrl)) {
    result.backlinkState = 'FAILED';
    return result;
  }

  try {
    const page = await safeFetch(scanUrl, { maxBytes: 512 * 1024, timeoutMs: 8000 });
    const targetHost = siteUrl && isHttpUrl(siteUrl) ? stripWww(new URL(siteUrl).host) : null;
    const matched = extractHrefs(page.body)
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
    result.error = result.error ?? (err as Error).message.slice(0, 300);
  }

  return result;
}
