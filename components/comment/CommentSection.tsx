// components/comment/CommentSection.tsx — 前台评论区：表单 + 列表 + 分页 + 固定链接详情
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, MessageSquare } from 'lucide-react';
import type { CommentFieldDef } from '@/lib/plugin/types';
import type { CommentView, CommentPage } from '@/lib/comment/types';
import CommentForm from './CommentForm';
import CommentList from './CommentList';

function readTargetId(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash;
  if (hash.startsWith('#comment-')) return hash.slice('#comment-'.length);
  const search = new URLSearchParams(window.location.search);
  return search.get('comment');
}

/** 仅更新点赞数，避免整页重载打断正在输入/展开的界面 */
function patchUpvotes(data: CommentPage, id: string, upvotes: number): CommentPage {
  const walk = (list: CommentView[]): CommentView[] =>
    list.map((c) => {
      if (c.id === id) return { ...c, upvotes };
      return c.replies.length ? { ...c, replies: walk(c.replies) } : c;
    });
  return { ...data, list: walk(data.list) };
}

export default function CommentSection({
  postId,
  pageId,
  targetKey,
  allowComment,
  fields = [],
  initial,
  showForm = true,
}: {
  postId?: string;
  pageId?: string;
  /** 非文章/页面的评论挂载点（见 lib/comment/targets.ts），如 links */
  targetKey?: string;
  allowComment: boolean;
  fields?: CommentFieldDef[];
  initial: CommentPage;
  showForm?: boolean;
}) {
  const [data, setData] = useState<CommentPage>(initial);
  const [page, setPage] = useState(initial.page || 1);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<CommentView | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const sectionRef = useRef<HTMLDivElement>(null);

  const query = postId
    ? `postId=${encodeURIComponent(postId)}`
    : targetKey
      ? `targetKey=${encodeURIComponent(targetKey)}`
      : `pageId=${encodeURIComponent(pageId || '')}`;

  const load = useCallback(
    async (nextPage: number, options?: { silent?: boolean }) => {
      if (!options?.silent) setLoading(true);
      try {
        const res = await fetch(`/api/comments?${query}&page=${nextPage}`, { cache: 'no-store' });
        if (!res.ok) return;
        const result = (await res.json()) as CommentPage;
        setData(result);
        setPage(result.page);
      } catch {
        /* 网络异常保留旧数据 */
      } finally {
        if (!options?.silent) setLoading(false);
      }
    },
    [query]
  );

  // 首屏之后按当前登录态重新取数（服务端首屏只含公开评论，用于 SEO）
  useEffect(() => {
    void load(1, { silent: true });
  }, [load]);

  // SSE：新评论、审核、置顶、私密切换、删除实时同步；点赞只增量更新数字
  useEffect(() => {
    if (!data.config.enableSse || typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/comments/stream?${query}`);
    let reloadTimer = 0;
    es.onmessage = (event) => {
      let payload: { type?: string; commentId?: string; upvotes?: number; status?: string } | null = null;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!payload?.commentId) return; // 连接握手事件
      // 待审评论只有作者本人可见，作者提交后已自行重新加载，其他人无需刷新
      if (payload.type === 'created' && payload.status === 'PENDING') return;
      if (payload.type === 'upvote' && typeof payload.upvotes === 'number') {
        setData((prev) => patchUpvotes(prev, payload!.commentId!, payload!.upvotes!));
        return;
      }
      window.clearTimeout(reloadTimer);
      // 加随机抖动，避免大量在线用户在同一时刻集中刷新
      reloadTimer = window.setTimeout(() => void load(page, { silent: true }), 300 + Math.random() * 500);
    };
    return () => {
      es.close();
      window.clearTimeout(reloadTimer);
    };
  }, [query, load, page, data.config.enableSse]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/comments/${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (res.ok) {
        const result = await res.json();
        setDetail(result.comment ?? null);
      }
    } catch {
      /* 详情读取失败不影响列表 */
    } finally {
      setDetailLoading(false);
    }
  }, []);

  // 固定链接：定位评论；当前页找不到则读取单条详情
  useEffect(() => {
    const id = readTargetId();
    if (!id) return;
    let cancelled = false;
    const tryLocate = () => {
      if (cancelled) return;
      const el = document.getElementById(`comment-${id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('comment-highlight');
        window.setTimeout(() => el.classList.remove('comment-highlight'), 2400);
      } else {
        void loadDetail(id);
      }
    };
    const timer = window.setTimeout(tryLocate, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [data, loadDetail]);

  const config = data.config;
  const viewer = data.viewer;
  // 全站评论总开关关闭：整个评论区不渲染（老页面缓存也能立即隐藏）
  if (config.commentsEnabled === false) return null;

  return (
    <div ref={sectionRef} className="space-y-6">
      {allowComment ? (
        showForm ? (
          <CommentForm
            postId={postId}
            pageId={pageId}
            targetKey={targetKey}
            fields={fields}
            config={config}
            viewer={viewer}
            onSubmitted={() => void load(1)}
          />
        ) : null
      ) : (
        <p className="flex items-center gap-1.5 text-sm text-fg-muted anim-fade-in">
          <MessageSquare className="h-4 w-4" />
          作者已关闭本文评论
        </p>
      )}

      {/* 固定链接指向的讨论 */}
      {(detail || detailLoading) && (
        <div className="anim-fade-in-up rounded-lg border border-primary/30 bg-primary/[0.03] p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-primary">你正在查看指定评论</span>
            <button
              type="button"
              onClick={() => {
                setDetail(null);
                const url = new URL(window.location.href);
                url.searchParams.delete('comment');
                url.hash = '';
                history.replaceState(history.state, '', url);
              }}
              className="text-xs text-fg-muted transition-colors hover:text-primary"
            >
              返回全部评论
            </button>
          </div>
          {detailLoading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-fg-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在定位评论
            </div>
          ) : detail ? (
            <CommentList
              comments={[detail]}
              config={config}
              viewer={viewer}
              postId={postId}
              pageId={pageId}
              targetKey={targetKey}
              onRefresh={() => void loadDetail(detail.id)}
            />
          ) : (
            <p className="py-2 text-sm text-fg-muted">该评论不存在或无权查看</p>
          )}
        </div>
      )}

      {loading && data.list.length === 0 ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-24 w-full" />
          ))}
        </div>
      ) : (
        <CommentList
          comments={data.list}
          config={config}
          viewer={viewer}
          postId={postId}
          pageId={pageId}
          targetKey={targetKey}
          onRefresh={() => void load(page)}
        />
      )}

      {/* 分页 */}
      {data.totalPages > 1 && (
        <div className="flex flex-col gap-3 border-t border-line pt-4 text-sm text-fg-muted anim-fade-in sm:flex-row sm:items-center sm:justify-between">
          <span>
            共 {data.total.toLocaleString('zh-CN')} 条 · 第 {data.page} / {data.totalPages} 页
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void load(page - 1)}
              disabled={page <= 1 || loading}
              className="inline-flex h-10 flex-1 items-center justify-center gap-1 rounded border border-line px-3.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:flex-none"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              上一页
            </button>
            <button
              type="button"
              onClick={() => void load(page + 1)}
              disabled={page >= data.totalPages || loading}
              className="inline-flex h-10 flex-1 items-center justify-center gap-1 rounded border border-line px-3.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:flex-none"
            >
              下一页
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
