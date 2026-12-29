// lib/geo/ip.ts — 系统统一的 IP 归属地服务（纯本地数据，不依赖第三方接口）
// 数据源：ip2region 离线库（node_modules/ip2region-ts/data/ip2region.xdb），
// 整库读入内存后查询，微秒级返回；结果做进程内缓存并落库（访问库 analytics.db 的 IpLocation 表），
// 同一个 IP 只解析一次，之后直接读数据库。
import 'server-only';
import * as Searcher from 'ip2region-ts';
import { analytics } from '@/lib/analytics';

export interface IpLocation {
  ip: string;
  /** 国家/地区，如「中国」 */
  country: string | null;
  /** 省/州 */
  region: string | null;
  /** 城市 */
  city: string | null;
  /** 运营商（部分记录为空） */
  isp: string | null;
  /** 拼好的展示文本：中国 江苏省 苏州市 · 电信 */
  location: string | null;
  /** 内网 / 回环 / 保留地址 */
  internal: boolean;
}

const CACHE_TTL_MS = 24 * 3600 * 1000;
const CACHE_LIMIT = 1000;
const cache = new Map<string, { value: IpLocation; at: number }>();
// 数据库缓存的刷新周期：每天凌晨任务会清理旧行，这里兜底 2 天
const DB_TTL_MS = 2 * 24 * 3600 * 1000;

let engineFailed = false;

// 开发环境 HMR 会重新执行模块，searcher 挂在 globalThis 上避免反复加载 11MB 数据
const GLOBAL_KEY = Symbol.for('rainynest.ip2region');
type SearcherInstance = ReturnType<typeof Searcher.newWithBuffer>;
type GlobalCache = { [GLOBAL_KEY]?: SearcherInstance | null };
const g = globalThis as unknown as GlobalCache;

/** 懒加载整个 xdb 到内存（约 11MB），失败后不再重试 */
function getEngine(): SearcherInstance | null {
  if (g[GLOBAL_KEY] !== undefined) return g[GLOBAL_KEY];
  if (engineFailed) return null;
  try {
    const buffer = Searcher.loadContentFromFile(Searcher.defaultDbFile);
    g[GLOBAL_KEY] = Searcher.newWithBuffer(buffer);
  } catch {
    engineFailed = true;
    g[GLOBAL_KEY] = null;
  }
  return g[GLOBAL_KEY] ?? null;
}

function empty(ip: string, internal = false): IpLocation {
  return {
    ip,
    country: null,
    region: null,
    city: null,
    isp: null,
    location: internal ? '内网地址' : null,
    internal,
  };
}

export function isInternalIp(ip: string): boolean {
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80') || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return a >= 224;
}

/** 解析 ip2region 的 `国家|区域|省份|城市|运营商` 文本 */
function parseRegion(ip: string, raw: string): IpLocation {
  const parts = raw.split('|').map((part) => part.trim());
  const pick = (index: number) => {
    const value = parts[index];
    return value && value !== '0' ? value : null;
  };
  const country = pick(0);
  const region = pick(2) ?? pick(1);
  const city = pick(3);
  const isp = pick(4);

  const display = [country, region, city]
    .filter((part): part is string => Boolean(part))
    .filter((part, index, arr) => arr.indexOf(part) === index);
  const location = display.length > 0 ? display.join(' ') : null;

  return {
    ip,
    country,
    region,
    city,
    isp,
    location: location ? (isp ? `${location} · ${isp}` : location) : isp,
    internal: false,
  };
}

/** 把查询结果写入进程缓存（超出上限时淘汰最旧的一条） */
function remember(ip: string, value: IpLocation) {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(ip, { value, at: Date.now() });
}

/** 查询 IP 归属地：统一入口，所有需要展示来源地的功能都走这里 */
export async function lookupIp(rawIp: string): Promise<IpLocation> {
  const ip = rawIp.trim();
  if (!ip) return empty(ip);
  // 内网 / 回环地址直接判定，不落库
  if (isInternalIp(ip)) return empty(ip, true);

  const cached = cache.get(ip);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  // 先查数据库缓存：已经查过的 IP 不再重复解析 ip2region
  try {
    const row = await analytics.ipLocation.findUnique({ where: { ip } });
    if (row && Date.now() - row.updatedAt.getTime() < DB_TTL_MS) {
      const value: IpLocation = {
        ip: row.ip,
        country: row.country,
        region: row.region,
        city: row.city,
        isp: row.isp,
        location: row.location,
        internal: row.internal,
      };
      remember(ip, value);
      return value;
    }
  } catch {
    // 数据库暂时不可用：退回本地解析
  }

  const searcher = getEngine();
  if (!searcher) return empty(ip);

  let result = empty(ip);
  try {
    const data = await searcher.search(ip);
    if (data?.region) result = parseRegion(ip, data.region);
  } catch {
    // 非法 IP 或库里没有记录：保持空结果
  }

  // 解析结果落库，供后续请求直接读取
  try {
    await analytics.ipLocation.upsert({
      where: { ip },
      update: {
        country: result.country,
        region: result.region,
        city: result.city,
        isp: result.isp,
        location: result.location,
        internal: result.internal,
      },
      create: {
        ip,
        country: result.country,
        region: result.region,
        city: result.city,
        isp: result.isp,
        location: result.location,
        internal: result.internal,
      },
    });
  } catch {
    // 落库失败不影响本次返回
  }

  remember(ip, result);
  return result;
}
