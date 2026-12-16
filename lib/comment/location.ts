// lib/comment/location.ts — IP 属地离线解析（ip2region，进程内缓存数据库）
import 'server-only';
import { loadContentFromFile, newWithBuffer, defaultDbFile } from 'ip2region-ts';

const GLOBAL_KEY = Symbol.for('rainynest.ip2region');
type Cache = { [GLOBAL_KEY]?: ReturnType<typeof newWithBuffer> | null };
const g = globalThis as unknown as Cache;

function getSearcher() {
  if (g[GLOBAL_KEY] !== undefined) return g[GLOBAL_KEY];
  try {
    g[GLOBAL_KEY] = newWithBuffer(loadContentFromFile(defaultDbFile));
  } catch (err) {
    console.error('[comment] ip2region 初始化失败，IP 属地降级为空:', err);
    g[GLOBAL_KEY] = null;
  }
  return g[GLOBAL_KEY];
}

/** 中国大陆显示省份，其他地区显示国家或地区（是否展示由站点开关决定，入库始终解析） */
export async function resolveIpLocation(ip: string | null | undefined): Promise<string | null> {
  if (!ip || ip === '127.0.0.1' || ip === '::1' || ip.startsWith('192.168.')) return null;
  const searcher = getSearcher();
  if (!searcher) return null;
  try {
    const result = await searcher.search(ip);
    const region = result.region || '';
    const [country, , province] = region.split('|');
    if (country === '中国' && province && province !== '0') return province;
    if (country && country !== '0') return country;
    return null;
  } catch {
    return null;
  }
}
