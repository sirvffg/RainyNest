// lib/link/backlink.ts — 自动寻找对方的友链页（反链检测页）
// 用途：友链没有填写反链页，或原来填写的页面失效（抓取失败 / 页面上找不到本站链接）时，
// 抓对方首页与常见友链页路径，找到第一个包含本站链接的页面作为反链检测页
import 'server-only';
import { safeFetch, type SafeFetchResult } from './safe-fetch';
import { isHttpUrl } from './url';
import { extractHrefs, stripWww } from './verify';
import { DEFAULT_DISCOVER_PATHS } from './discover-paths';

/** 首页里链接文本或路径像友链页的关键词 */
const FRIEND_PAGE_PATTERN = /(friend|blogroll|links?($|\/|\.)|友情|友链|链接|邻居|圈子)/i;

/** 抓首页收集友链页链接的超时上限：慢站点（单次请求十秒级）也尽量拿到它自己声明的友链页 */
const HOME_TIMEOUT_MS = 12_000;

export interface BacklinkDiscovery {
  /** 找到的友链页地址（反链检测页） */
  scanUrl: string;
  /** 该页面中指向本站的具体链接；页面里没有本站链接时为 null（仅在 allowUnmatched 时出现） */
  matchedUrl: string | null;
}

function hostOf(url: string): string | null {
  try {
    return stripWww(new URL(url).host);
  } catch {
    return null;
  }
}

/**
 * 候选地址的两种写法：/friends 与 /friends/。
 * 有些站点只认带尾斜杠的地址，不带斜杠会直接断连；带扩展名（/links.html）或已有斜杠的不再补。
 */
function withSlashVariants(url: string): string[] {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (path.endsWith('/') || /\.[a-z0-9]{1,6}$/i.test(path)) return [url];
    const slashed = new URL(parsed.toString());
    slashed.pathname = `${path}/`;
    return [url, slashed.toString()];
  } catch {
    return [url];
  }
}

/**
 * 在对方站点里寻找友链页：
 * 1. 抓首页，挑出同站且路径/文本像友链页的链接；
 * 2. 补上后台配置的候选路径（paths，默认内置常见路径）；
 * 3. 逐个抓取，第一个包含本站链接的页面即为结果。
 * options.deadline 为总时间预算（毫秒时间戳），到点立即停止，供定时任务避免超时。
 * options.allowUnmatched 允许在没有页面链接回本站时，退回第一个路径像友链页的可访问页面
 * （后台手动「抓取」用：先拿到对方友链页地址，是否真链接回本站交给反链检测判断）。
 */
export async function discoverBacklinkPage(
  siteHomeUrl: string,
  ourSiteUrl: string,
  options: {
    deadline?: number;
    maxCandidates?: number;
    timeoutMs?: number;
    allowUnmatched?: boolean;
    /** 候选路径；传空数组表示只用首页里找到的友链页链接 */
    paths?: string[];
  } = {}
): Promise<BacklinkDiscovery | null> {
  if (!isHttpUrl(siteHomeUrl) || !isHttpUrl(ourSiteUrl)) return null;
  const ourHost = hostOf(ourSiteUrl);
  if (!ourHost) return null;
  const timeoutMs = options.timeoutMs ?? 5000;
  const expired = () => Boolean(options.deadline && Date.now() > options.deadline);

  let origin: string;
  try {
    origin = new URL(siteHomeUrl).origin;
  } catch {
    return null;
  }

  // 首页里声明的友链页链接更可信，排在最前面；后台配置的候选路径随后
  const homeCandidates = new Set<string>();
  try {
    // 首页只用来收集它自己声明的友链页链接，给个更短的超时：慢站点不值得为它等十几秒
    const home = await safeFetch(siteHomeUrl, {
      maxBytes: 512 * 1024,
      timeoutMs: Math.min(timeoutMs, HOME_TIMEOUT_MS),
    });
    const homeHost = hostOf(home.url);
    for (const href of extractHrefs(home.body)) {
      try {
        const target = new URL(href, home.url);
        if (hostOf(target.toString()) !== homeHost) continue;
        // 路径或锚文本附近的关键词不够可靠，这里只看路径
        if (!FRIEND_PAGE_PATTERN.test(decodeURIComponent(target.pathname))) continue;
        if (target.pathname === '/' || target.pathname === '') continue;
        homeCandidates.add(target.toString());
      } catch {
        /* 忽略无法解析的链接 */
      }
    }
  } catch {
    /* 首页抓不到时只试候选路径 */
  }
  const candidates = [...homeCandidates];
  for (const path of options.paths ?? DEFAULT_DISCOVER_PATHS) {
    try {
      const url = /^https?:\/\//i.test(path) ? path : new URL(path, origin).toString();
      if (!homeCandidates.has(url)) candidates.push(url);
    } catch {
      /* 忽略非法路径 */
    }
  }
  const homeCount = homeCandidates.size;

  // 限制抓取数量，避免单个站点消耗过多请求
  let fallback: BacklinkDiscovery | null = null;
  const targets = candidates.slice(0, options.maxCandidates ?? 8);
  for (let index = 0; index < targets.length; index += 1) {
    const candidate = targets[index];
    if (expired()) break;
    // 单次抓取不能超过剩余预算，否则最后一个候选会把总耗时拖出预算
    const budgetLeft = options.deadline ? options.deadline - Date.now() : timeoutMs;
    const requestTimeoutMs = Math.max(1500, Math.min(timeoutMs, budgetLeft));
    // 很多站点只认带尾斜杠的地址（/friends/ 有页面、/friends 直接卡住），两种写法并发，
    // 谁先拿到可访问页面就用谁，不陪最慢的那个等到超时
    const page = await firstReachable(withSlashVariants(candidate), requestTimeoutMs);
    if (!page) continue;
    const matched = extractHrefs(page.body)
      .map((href) => {
        try {
          return new URL(href, page.url);
        } catch {
          return null;
        }
      })
      .find((target) => target && hostOf(target.toString()) === ourHost);
    if (matched) return { scanUrl: page.url, matchedUrl: matched.toString() };
    // 可访问但没链接回本站：路径像友链页的先记下，没有更好的结果时再退回它
    if (options.allowUnmatched && !fallback) {
      const path = decodeURIComponent(new URL(page.url).pathname);
      if (FRIEND_PAGE_PATTERN.test(path)) fallback = { scanUrl: page.url, matchedUrl: null };
    }
    // 已经有兜底结果，且首页里声明的链接都试过了：不再往下磨，慢站点每次请求要十几秒
    if (fallback && index + 1 >= homeCount) break;
  }
  return fallback;
}

/** 并发抓多个写法，返回第一个可访问（状态码 < 400）的页面；全都失败返回 null */
async function firstReachable(targets: string[], timeoutMs: number): Promise<SafeFetchResult | null> {
  if (targets.length === 0) return null;
  return new Promise((resolve) => {
    let pending = targets.length;
    let settled = false;
    for (const target of targets) {
      safeFetch(target, { maxBytes: 512 * 1024, timeoutMs })
        .then((page) => {
          if (settled) return;
          if (page.status < 400) {
            settled = true;
            resolve(page);
            return;
          }
          pending -= 1;
          if (pending === 0) {
            settled = true;
            resolve(null);
          }
        })
        .catch(() => {
          if (settled) return;
          pending -= 1;
          if (pending === 0) {
            settled = true;
            resolve(null);
          }
        });
    }
  });
}
