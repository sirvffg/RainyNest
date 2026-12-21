// lib/upload/private-cache.ts — 私有附件路径缓存（中间件与业务代码共享）
// middleware 每个 /uploads 请求都要判断「这个文件是不是私有」，直接查库成本高，
// 这里用进程级缓存（globalThis，保证中间件与路由处理器拿到同一份），
// 可见性变更 / 记录删除时由业务代码主动失效，避免旧状态残留。
export interface PrivatePathEntry {
  isPrivate: boolean;
  at: number;
}

const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 1000;

const KEY = Symbol.for('rainynest.privateUploadCache');

function store(): Map<string, PrivatePathEntry> {
  const g = globalThis as unknown as { [KEY]?: Map<string, PrivatePathEntry> };
  if (!g[KEY]) g[KEY] = new Map();
  return g[KEY] as Map<string, PrivatePathEntry>;
}

/** 读取缓存；过期或不存在返回 null */
export function readPrivateCache(pathname: string): boolean | null {
  const entry = store().get(pathname);
  if (!entry) return null;
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    store().delete(pathname);
    return null;
  }
  return entry.isPrivate;
}

/** 写入缓存（超上限时整体清空，避免无界增长） */
export function writePrivateCache(pathname: string, isPrivate: boolean): void {
  const map = store();
  if (map.size >= CACHE_MAX) map.clear();
  map.set(pathname, { isPrivate, at: Date.now() });
}

/** 主动失效：可见性变更、删除附件后调用，立即生效 */
export function invalidatePrivateCache(pathname: string | null | undefined): void {
  if (!pathname) return;
  store().delete(pathname);
}
