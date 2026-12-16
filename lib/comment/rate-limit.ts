// lib/comment/rate-limit.ts — 评论相关接口的轻量内存限流（单进程部署足够）
type Bucket = { count: number; resetAt: number };

const GLOBAL_KEY = Symbol.for('rainynest.commentRateLimit');
const store = (globalThis as unknown as { [GLOBAL_KEY]?: Map<string, Bucket> })[GLOBAL_KEY] ?? new Map();
(globalThis as unknown as { [GLOBAL_KEY]?: Map<string, Bucket> })[GLOBAL_KEY] = store;

/**
 * 固定窗口限流。
 * @returns true 表示已超限，应拒绝请求
 */
export function isRateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = store.get(key);
  if (!bucket || bucket.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    if (store.size > 5000) {
      for (const [k, v] of store) if (v.resetAt <= now) store.delete(k);
    }
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}
