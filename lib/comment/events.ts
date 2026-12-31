// lib/comment/events.ts — 评论实时事件总线（SSE 用，进程内发布订阅）
// 说明：单进程部署即可；多实例部署需要换成 Redis / 数据库通知，当前不做
import 'server-only';

export type CommentEvent =
  | { type: 'created' | 'updated' | 'deleted'; commentId: string; status?: string; at: number }
  | { type: 'upvote'; commentId: string; upvotes: number; at: number };

type CommentEventInput =
  | { type: 'created' | 'updated' | 'deleted'; commentId: string; status?: string }
  | { type: 'upvote'; commentId: string; upvotes: number };

type Listener = (event: CommentEvent) => void;
type Target = { postId?: string | null; pageId?: string | null; targetKey?: string | null };

const GLOBAL_KEY = Symbol.for('rainynest.commentEventBus');
type Store = Map<string, Set<Listener>>;

function store(): Store {
  const g = globalThis as unknown as { [GLOBAL_KEY]?: Store };
  if (!g[GLOBAL_KEY]) g[GLOBAL_KEY] = new Map();
  return g[GLOBAL_KEY]!;
}

export function commentTargetKey(target: Target): string | null {
  if (target.postId) return `post:${target.postId}`;
  if (target.pageId) return `page:${target.pageId}`;
  if (target.targetKey) return `target:${target.targetKey}`;
  return null;
}

/** 后台评论列表的全站订阅频道（不含点赞事件） */
const ADMIN_KEY = 'admin:comments';

/** 订阅全站评论变更：后台列表用，实时补入新评论 */
export function subscribeAdminCommentEvents(listener: Listener): () => void {
  return subscribeCommentEvents(ADMIN_KEY, listener);
}

/** 订阅某个评论目标（文章或页面）的事件 */
export function subscribeCommentEvents(key: string, listener: Listener): () => void {
  const s = store();
  const set = s.get(key) ?? new Set<Listener>();
  set.add(listener);
  s.set(key, set);
  if (s.size > 2000) {
    // 防御性清理空集合
    for (const [k, v] of s) if (v.size === 0) s.delete(k);
  }
  return () => {
    set.delete(listener);
    if (set.size === 0) s.delete(key);
  };
}

/** 发布评论变更事件，供前台 SSE 实时刷新 */
export function publishCommentEvent(target: Target, event: CommentEventInput): void {
  const key = commentTargetKey(target);
  if (!key) return;
  const full = { ...event, at: Date.now() } as CommentEvent;
  const dispatch = (channel: string) => {
    for (const listener of store().get(channel) ?? []) {
      try {
        listener(full);
      } catch { /* 单个订阅者异常不影响其他订阅者 */ }
    }
  };
  dispatch(key);
  // 后台列表只关心增删改，点赞不触发刷新
  if (event.type !== 'upvote') dispatch(ADMIN_KEY);
}
