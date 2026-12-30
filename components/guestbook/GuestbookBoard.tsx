// components/guestbook/GuestbookBoard.tsx — 前台留言板：留言表单 + 留言列表（独立于评论系统）
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Clock3,
  Loader2,
  MessageCircleReply,
  NotebookPen,
  Pin,
  RefreshCw,
  Send,
  Trash2,
  UserRound,
} from 'lucide-react';
import CaptchaField, { type CaptchaPayload } from '@/components/shared/CaptchaField';
import SiteOwnerBadge from '@/components/shared/SiteOwnerBadge';

interface GuestbookItem {
  id: string;
  nickname: string;
  website: string | null;
  content: string;
  pinned: boolean;
  reply: string | null;
  repliedAt: string | null;
  createdAt: string;
  owner: boolean;
  /** 站长本人的留言 */
  siteOwner?: boolean;
}

interface GuestbookResponse {
  enabled: boolean;
  items: GuestbookItem[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
  viewer?: { loggedIn: boolean; name: string | null; canManage: boolean };
}

const PAGE_SIZE = 10;
const MAX_CONTENT = 2000;

const inputClass =
  'w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-fg-muted/60 focus:border-primary focus:ring-2 focus:ring-primary/20';

/** 相对时间：超过 30 天回退到日期 */
function timeAgo(input: string): string {
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day} 天前`;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

export default function GuestbookBoard({
  moderation,
  allowAnonymous = true,
}: {
  moderation: boolean;
  allowAnonymous?: boolean;
}) {
  const [items, setItems] = useState<GuestbookItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [viewer, setViewer] = useState<GuestbookResponse['viewer']>();

  // 表单
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [content, setContent] = useState('');
  const [captcha, setCaptcha] = useState<CaptchaPayload>({});
  const [captchaReset, setCaptchaReset] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'pending'; text: string } | null>(null);
  const [formError, setFormError] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const noticeTimer = useRef<number | null>(null);

  const applyData = useCallback((data: GuestbookResponse) => {
    setItems(data.items ?? []);
    setTotal(data.total ?? 0);
    setPage(data.page ?? 1);
    setTotalPages(data.totalPages ?? 1);
    setViewer(data.viewer);
  }, []);

  // 首屏加载
  useEffect(() => {
    let disposed = false;
    void (async () => {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(`/api/guestbook?page=1&size=${PAGE_SIZE}`, { cache: 'no-store' });
        const data = (await res.json()) as GuestbookResponse & { error?: string };
        if (!res.ok) throw new Error(data.error || '留言加载失败');
        if (!disposed) applyData(data);
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : '留言加载失败');
      }
      if (!disposed) setLoading(false);
    })();
    return () => {
      disposed = true;
    };
  }, [applyData]);

  useEffect(() => {
    return () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    };
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const next = page + 1;
      const res = await fetch(`/api/guestbook?page=${next}&size=${PAGE_SIZE}`, { cache: 'no-store' });
      const data = (await res.json()) as GuestbookResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || '加载失败');
      setItems((prev) => [...prev, ...(data.items ?? [])]);
      setPage(data.page ?? next);
      setTotalPages(data.totalPages ?? next);
      setTotal(data.total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    }
    setLoadingMore(false);
  }, [loadingMore, page]);

  async function reload() {
    try {
      const res = await fetch(`/api/guestbook?page=1&size=${PAGE_SIZE}`, { cache: 'no-store' });
      const data = (await res.json()) as GuestbookResponse & { error?: string };
      if (res.ok) applyData(data);
    } catch {
      /* 静默失败，保留旧列表 */
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setFormError('');
    setNotice(null);
    if (!content.trim()) {
      setFormError('请先写下留言内容');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nickname: nickname.trim() || undefined,
          email: email.trim() || undefined,
          website: website.trim() || undefined,
          content: content.trim(),
          captchaCode: captcha.code,
          captchaToken: captcha.turnstileToken,
        }),
      });
      const data = (await res.json()) as { error?: string; pending?: boolean };
      if (!res.ok) throw new Error(data.error || '留言提交失败');

      setContent('');
      setCaptcha({ enabled: captcha.enabled });
      setCaptchaReset((n) => n + 1);
      setNotice({
        type: data.pending ? 'pending' : 'ok',
        text: data.pending ? '留言已提交 审核通过后会出现在这里' : '留言已发布 感谢你的到访',
      });
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
      noticeTimer.current = window.setTimeout(() => setNotice(null), 6000);
      if (!data.pending) void reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '留言提交失败');
      setCaptchaReset((n) => n + 1);
    }
    setSubmitting(false);
  }

  async function remove(id: string) {
    if (deletingId) return;
    if (pendingDelete !== id) {
      setPendingDelete(id);
      window.setTimeout(() => setPendingDelete((cur) => (cur === id ? null : cur)), 3000);
      return;
    }
    setPendingDelete(null);
    setDeletingId(id);
    try {
      const res = await fetch(`/api/guestbook/${id}`, { method: 'DELETE' });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || '删除失败');
      // 先播放消失动画再从列表移除
      window.setTimeout(() => {
        setItems((prev) => prev.filter((item) => item.id !== id));
        setTotal((n) => Math.max(0, n - 1));
        setDeletingId(null);
      }, 260);
    } catch (err) {
      setDeletingId(null);
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  return (
    <div className="mt-8 space-y-8">
      {/* 留言表单：关闭匿名留言且未登录时只展示登录入口 */}
      {allowAnonymous === false && viewer === undefined ? (
        <div className="skeleton mt-8 h-64 w-full rounded-2xl" />
      ) : allowAnonymous === false && !viewer?.loggedIn ? (
        <div className="anim-fade-in-up mt-8 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line bg-bg-secondary/30 px-6 py-12 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-bg-secondary text-primary">
            <UserRound className="h-6 w-6" />
          </span>
          <p className="text-sm text-fg-muted">留言板仅对登录用户开放</p>
          <Link href="/signin" className="liquid-btn liquid-btn-sm mt-1 inline-flex items-center gap-1.5">
            <UserRound className="h-4 w-4" />
            去登录
          </Link>
        </div>
      ) : (
      <form
        onSubmit={submit}
        className="anim-fade-in-up rounded-2xl border border-line bg-bg p-5 shadow-[0_18px_50px_-38px_color-mix(in_srgb,var(--color-primary)_55%,transparent)] transition-shadow duration-300 focus-within:shadow-[0_22px_60px_-34px_color-mix(in_srgb,var(--color-primary)_60%,transparent)] sm:p-6"
        style={{ animationDelay: '0.05s' }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <NotebookPen className="h-4 w-4 text-primary" />
          写下想说的话
          {moderation && (
            <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] font-normal text-fg-muted">
              <Clock3 className="h-3 w-3" />
              先审后发
            </span>
          )}
        </div>

        {viewer?.loggedIn ? (
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-bg-secondary px-3 py-1.5 text-xs text-fg-muted">
            <UserRound className="h-3.5 w-3.5 text-primary" />
            以 {viewer.name || '当前账号'} 的身份留言
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <input
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="昵称 *"
              maxLength={24}
              className={inputClass}
            />
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="邮箱 选填 不公开"
              maxLength={160}
              className={inputClass}
            />
            <input
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="网站 选填"
              maxLength={300}
              className={inputClass}
            />
          </div>
        )}

        <div className="relative mt-3">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value.slice(0, MAX_CONTENT))}
            placeholder="留下你的想法 建议 或者只是打个招呼"
            rows={5}
            maxLength={MAX_CONTENT}
            className={`${inputClass} resize-none pb-8 leading-relaxed`}
          />
          <span className="pointer-events-none absolute bottom-2.5 right-3 text-[11px] tabular-nums text-fg-muted/70">
            {content.length}/{MAX_CONTENT}
          </span>
        </div>

        <CaptchaField
          scene="guestbook"
          endpoint="/api/captcha"
          resetKey={captchaReset}
          onChange={setCaptcha}
          className="mt-3"
        />

        {formError && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-red-500 anim-fade-in">
            <RefreshCw
              className="h-3.5 w-3.5 cursor-pointer"
              onClick={() => {
                setFormError('');
                setCaptchaReset((n) => n + 1);
              }}
            />
            {formError}
          </p>
        )}

        {notice && (
          <p
            className={`mt-3 flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs anim-fade-in ${
              notice.type === 'ok'
                ? 'bg-emerald-50 text-emerald-600'
                : 'bg-amber-50 text-amber-600'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {notice.text}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-fg-muted">
            {viewer?.loggedIn || !allowAnonymous ? '' : (
              <>
                支持匿名留言 也可以
                <Link href="/signin" className="mx-1 text-primary transition-opacity hover:opacity-70">
                  登录
                </Link>
                后留言
              </>
            )}
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {submitting ? '提交中' : '发布留言'}
          </button>
        </div>
      </form>
      )}

      {/* 留言列表 */}
      <section className="anim-fade-in-up" style={{ animationDelay: '0.12s' }}>
        <div className="flex items-end justify-between gap-3">
          <h2 className="text-lg font-semibold">全部留言</h2>
          <span className="text-xs tabular-nums text-fg-muted">{total} 条</span>
        </div>

        {loading ? (
          <div className="mt-4 space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-24 w-full rounded-xl" />
            ))}
          </div>
        ) : error && items.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-line p-10 text-center text-sm text-fg-muted anim-fade-in">
            {error}
            <button
              type="button"
              onClick={() => void reload()}
              className="ml-2 inline-flex items-center gap-1 text-primary transition-opacity hover:opacity-70 active:scale-95"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-line p-12 text-center text-sm text-fg-muted anim-fade-in">
            还没有留言 来做第一个留言的人吧
          </div>
        ) : (
          <div className="stagger mt-4 space-y-3">
            {items.map((item) => (
              <article
                key={item.id}
                className={`group relative rounded-xl border border-line bg-bg p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-[0_14px_34px_-26px_color-mix(in_srgb,var(--color-primary)_55%,transparent)] sm:p-5 ${
                  deletingId === item.id ? 'pointer-events-none scale-95 opacity-0' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-sm font-semibold text-primary transition-transform duration-300 group-hover:scale-105">
                    {item.nickname.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {item.website ? (
                        <a
                          href={item.website}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="text-sm font-medium transition-colors duration-200 hover:text-primary"
                        >
                          {item.nickname}
                        </a>
                      ) : (
                        <span className="text-sm font-medium">{item.nickname}</span>
                      )}
                      {item.siteOwner && <SiteOwnerBadge />}
                      {item.pinned && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] leading-none text-primary">
                          <Pin className="h-3 w-3" />
                          置顶
                        </span>
                      )}
                      <time className="text-[11px] text-fg-muted">{timeAgo(item.createdAt)}</time>
                      {item.owner && (
                        <button
                          type="button"
                          onClick={() => void remove(item.id)}
                          title={pendingDelete === item.id ? '再次点击确认删除' : '删除自己的留言'}
                          className={`ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-all duration-200 active:scale-90 ${
                            pendingDelete === item.id
                              ? 'bg-red-50 text-red-500'
                              : 'text-fg-muted/60 opacity-0 hover:text-red-500 group-hover:opacity-100'
                          }`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {pendingDelete === item.id ? '确认删除' : '删除'}
                        </button>
                      )}
                    </div>
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg">
                      {item.content}
                    </p>

                    {item.reply && (
                      <div className="mt-3 rounded-lg border-l-2 border-primary/50 bg-bg-secondary/60 px-3 py-2 anim-fade-in-up">
                        <p className="flex items-center gap-1 text-[11px] font-medium text-primary">
                          <MessageCircleReply className="h-3.5 w-3.5" />
                          站长回复
                          {item.repliedAt && (
                            <span className="font-normal text-fg-muted">{timeAgo(item.repliedAt)}</span>
                          )}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg-muted">
                          {item.reply}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {!loading && page < totalPages && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={loadingMore}
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-4 py-2 text-xs text-fg-muted transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {loadingMore ? '加载中' : '加载更多'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
