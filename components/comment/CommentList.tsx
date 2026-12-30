// components/comment/CommentList.tsx — 评论列表：点赞、回复、管理、私密/置顶标识、固定链接、回复分页
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LottieEmojiHtml } from './LottieEmoji';
import {
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Copy,
  CornerDownRight,
  Heart,
  Loader2,
  Lock,
  Pencil,
  Pin,
  PinOff,
  Settings2,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { CommentView, PublicCommentConfig } from '@/lib/comment/types';
import { commentPlainText } from '@/lib/comment/text';
import CommentForm from './CommentForm';
import CommentEditor, { type CommentEditorHandle } from './CommentEditor';
import { copyText, formatDateTime, parseUa, timeAgo } from './utils';
import SiteOwnerBadge from '@/components/shared/SiteOwnerBadge';

const UPVOTED_KEY = 'rn-comment-upvoted';

function readUpvoted(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(UPVOTED_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function Avatar({ src, name }: { src?: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  // 头像服务切换后 src 会变化，需要重置失败状态，否则一直停留在首字母
  useEffect(() => setFailed(false), [src]);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-10 w-10 shrink-0 rounded-full border border-line/60 object-cover transition-transform duration-200 hover:scale-105 md:h-9 md:w-9"
      />
    );
  }
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-sm font-semibold text-fg-muted transition-colors duration-200 hover:text-primary md:h-9 md:w-9">
      {(name || '?').charAt(0)}
    </span>
  );
}

function Badge({
  icon: Icon,
  children,
  tone = 'muted',
}: {
  icon: typeof Lock;
  children: React.ReactNode;
  tone?: 'muted' | 'primary' | 'amber';
}) {
  const toneCls =
    tone === 'primary'
      ? 'bg-primary/10 text-primary'
      : tone === 'amber'
        ? 'bg-amber-50 text-amber-600'
        : 'bg-bg-secondary text-fg-muted';
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] ${toneCls}`}>
      <Icon className="h-3 w-3" />
      {children}
    </span>
  );
}

function ManageMenu({
  comment,
  canManage,
  isRoot,
  onChange,
  onEdit,
  onDelete,
}: {
  comment: CommentView;
  canManage: boolean;
  isRoot: boolean;
  onChange: (patch: Record<string, unknown>) => Promise<void>;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = window.innerWidth < 768 ? Math.min(180, window.innerWidth - 16) : 148;
    const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
    // 菜单高度随可见项数量变化，底部放不下时改为向上展开
    const estHeight = 44 + 10 * 8;
    const below = rect.bottom + 6;
    const top = below + estHeight > window.innerHeight ? Math.max(8, rect.top - estHeight - 6) : below;
    setPos({ top, left });
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onViewportChange = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [open]);

  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className={`flex h-8 items-center gap-1 rounded px-2 text-xs transition-colors hover:bg-bg-secondary hover:text-primary active:scale-95 md:h-7 md:px-1.5 ${open ? 'bg-bg-secondary text-primary' : 'text-fg-muted'}`}
      >
        <Settings2 className="h-3.5 w-3.5" />
        管理
      </button>
      {open && pos && createPortal(
        // 管理菜单挂到 body，避免被后续评论卡片的层叠上下文覆盖
        <div
          ref={menuRef}
          style={{ top: pos.top, left: pos.left }}
          className="anim-fade-in-down fixed z-[120] w-max min-w-[10rem] rounded-lg border border-line bg-bg p-1 shadow-xl"
        >
          {comment.canEdit && (
            <button type="button" onClick={run(onEdit)} className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-xs transition-colors hover:bg-bg-secondary md:px-2.5 md:py-1.5">
              <Pencil className="h-3.5 w-3.5" /> 编辑
            </button>
          )}
          {canManage && !comment.pinned && isRoot && (
            <button type="button" onClick={run(() => void onChange({ pinned: true }))} className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-xs transition-colors hover:bg-bg-secondary md:px-2.5 md:py-1.5">
              <Pin className="h-3.5 w-3.5" /> 置顶
            </button>
          )}
          {canManage && comment.pinned && (
            <button type="button" onClick={run(() => void onChange({ pinned: false }))} className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-xs transition-colors hover:bg-bg-secondary md:px-2.5 md:py-1.5">
              <PinOff className="h-3.5 w-3.5" /> 取消置顶
            </button>
          )}
          {canManage && comment.status !== 'APPROVED' && (
            <button type="button" onClick={run(() => void onChange({ status: 'APPROVED' }))} className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-xs text-blue-600 transition-colors hover:bg-blue-50 md:px-2.5 md:py-1.5">
              <Check className="h-3.5 w-3.5" /> 通过审核
            </button>
          )}
          {canManage && (
            <button type="button" onClick={run(() => void onChange({ hidden: !comment.hidden }))} className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-xs transition-colors hover:bg-bg-secondary md:px-2.5 md:py-1.5">
              {comment.hidden ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {comment.hidden ? '设为公开' : '设为私密'}
            </button>
          )}
          {comment.canDelete && (
            <button type="button" onClick={run(onDelete)} className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-xs text-red-500 transition-colors hover:bg-red-50 md:px-2.5 md:py-1.5">
              <Trash2 className="h-3.5 w-3.5" /> 删除
            </button>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

function CommentItem({
  comment,
  isReply,
  config,
  viewer,
  replyingTo,
  setReplyingTo,
  onRefresh,
  upvoted,
  onUpvote,
}: {
  comment: CommentView;
  isReply?: boolean;
  rootId: string;
  config: PublicCommentConfig;
  viewer: { loggedIn: boolean; canManage: boolean };
  replyingTo: string | null;
  setReplyingTo: (id: string | null) => void;
  onRefresh: () => void;
  upvoted: Set<string>;
  onUpvote: (id: string, liked: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editHtml, setEditHtml] = useState('');
  const [editText, setEditText] = useState('');
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [count, setCount] = useState(comment.upvotes);
  const editEditorRef = useRef<CommentEditorHandle | null>(null);

  useEffect(() => setCount(comment.upvotes), [comment.upvotes]);

  const ua = useMemo(() => parseUa(comment.ua), [comment.ua]);
  const hasUpvoted = upvoted.has(comment.id);

  async function handleUpvote() {
    const nextLiked = !hasUpvoted;
    setCount((v) => Math.max(0, v + (nextLiked ? 1 : -1)));
    onUpvote(comment.id, nextLiked);
    try {
      const res = await fetch(`/api/comments/${comment.id}/upvote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: nextLiked ? 'up' : 'down' }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && typeof data?.upvotes === 'number') setCount(data.upvotes);
    } catch {
      /* 点赞失败保留乐观值 */
    }
  }

  async function handleChange(patch: Record<string, unknown>) {
    const res = await fetch(`/api/comments/${comment.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      alert(data?.error || '操作失败');
      return;
    }
    onRefresh();
  }

  // 开始编辑：拉取详情拿到不含动态表情转换的 editorHtml，历史 Markdown 评论也会转成 HTML
  async function startEdit() {
    if (loadingEdit) return;
    setEditing(true);
    setLoadingEdit(true);
    try {
      const res = await fetch(`/api/comments/${comment.id}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.comment) {
        const html = typeof data.comment.editorHtml === 'string' ? data.comment.editorHtml : '';
        setEditHtml(html);
        setEditText(commentPlainText(html, 'html'));
      } else {
        setEditing(false);
        alert(data?.error || '无法加载评论内容');
      }
    } catch {
      setEditing(false);
      alert('网络异常 请稍后再试');
    } finally {
      setLoadingEdit(false);
    }
  }

  async function saveEdit() {
    const text = editText.trim();
    if (!text) return;
    setSaving(true);
    try {
      // 编辑时同样先上传待插入图片，避免 blob 预览地址被保存进评论
      const finalHtml = (await editEditorRef.current?.flushPendingUploads()) ?? editHtml;
      if (/src="blob:/i.test(finalHtml)) {
        alert('图片上传未完成，请重试');
        return;
      }
      const res = await fetch(`/api/comments/${comment.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: finalHtml, format: 'html' }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        alert(data?.error || '保存失败');
        return;
      }
      setEditing(false);
      setEditHtml('');
      setEditText('');
      onRefresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirm('确定删除这条评论吗 删除后无法恢复')) return;
    const res = await fetch(`/api/comments/${comment.id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      alert(data?.error || '删除失败');
      return;
    }
    onRefresh();
  }

  async function handleCopy() {
    const url = `${window.location.origin}${window.location.pathname}?comment=${comment.id}#comment-${comment.id}`;
    if (await copyText(url)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div id={`comment-${comment.id}`} className={`anim-fade-in-up ${isReply ? 'relative' : ''}`}>
      <div className="flex gap-3">
        {isReply && (
          <CornerDownRight className="mt-1.5 h-4 w-4 shrink-0 text-fg-muted/50" />
        )}
        <Avatar src={comment.author.avatar} name={comment.author.name} />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {comment.author.website ? (
              <a
                href={comment.author.website}
                target="_blank"
                rel="noopener noreferrer nofollow ugc"
                className="max-w-full break-all text-sm font-semibold transition-colors hover:text-primary"
              >
                {comment.author.name}
              </a>
            ) : (
              <span className="max-w-full break-all text-sm font-semibold">{comment.author.name}</span>
            )}

            {comment.author.siteOwner && <SiteOwnerBadge />}
            {comment.hidden && (config.showPrivateBadge || viewer.canManage) && (
              <Badge icon={Lock}>私密</Badge>
            )}
            {comment.pinned && <Badge icon={Pin} tone="primary">置顶</Badge>}
            {comment.status === 'PENDING' && <Badge icon={Clock} tone="amber">审核中</Badge>}

            {comment.ua && (
              <span className="text-[11px] text-fg-muted/80">
                <span className="hidden sm:inline">{ua.device} · </span>
                {ua.os} · {ua.browser}
              </span>
            )}
            {comment.ipLocation && (
              <span className="text-[11px] text-fg-muted/80">IP属地 {comment.ipLocation}</span>
            )}

            <button
              type="button"
              onClick={() => void handleCopy()}
              title={formatDateTime(comment.createdAt)}
              className="group inline-flex items-center gap-1 text-[11px] text-fg-muted transition-colors hover:text-primary"
            >
              {copied ? <CheckCheck className="h-3 w-3" /> : <Copy className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" />}
              <span suppressHydrationWarning>{copied ? '已复制链接' : timeAgo(comment.createdAt)}</span>
            </button>
            {/* 编辑标记只给作者本人和管理员看，访客不显示 */}
            {comment.editedAt && (comment.canEdit || viewer.canManage) && (
              <span className="text-[11px] text-fg-muted/70">已编辑</span>
            )}
          </div>

          {editing ? (
            <div className="mt-2">
              {loadingEdit ? (
                <div className="flex items-center gap-2 rounded border border-line bg-bg px-3 py-6 text-xs text-fg-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在加载评论内容
                </div>
              ) : (
                <CommentEditor
                  ref={editEditorRef}
                  value={editHtml}
                  onChange={(html, text) => {
                    setEditHtml(html);
                    setEditText(text);
                  }}
                  maxLength={5000}
                  minHeight={100}
                  canUpload={config.canUpload}
                  uploadMaxSize={config.uploadMaxSize}
                  enableEmoji={config.enableEmoji}
                />
              )}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => void saveEdit()}
                  disabled={saving || loadingEdit || !editText.trim()}
                  className="inline-flex items-center gap-1 rounded bg-primary px-3 py-1.5 text-xs text-white transition-all hover:bg-primary-hover active:scale-95 disabled:opacity-60"
                >
                  {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setEditHtml('');
                    setEditText('');
                  }}
                  className="inline-flex items-center gap-1 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all hover:border-primary hover:text-primary active:scale-95"
                >
                  <X className="h-3 w-3" />
                  取消
                </button>
              </div>
            </div>
          ) : (
            <LottieEmojiHtml
              className="comment-content mt-1.5 break-words text-sm leading-relaxed"
              html={comment.contentHtml || ''}
            />
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1 md:gap-0.5">
            <button
              type="button"
              onClick={() => void handleUpvote()}
              aria-pressed={hasUpvoted}
              title={hasUpvoted ? '取消点赞' : '点赞'}
              className={`inline-flex h-9 items-center gap-1 rounded px-2 text-xs transition-all duration-200 active:scale-95 md:h-7 md:px-1.5 ${
                hasUpvoted ? 'text-red-500' : 'text-fg-muted hover:bg-bg-secondary hover:text-red-500'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 transition-transform ${hasUpvoted ? 'scale-110 fill-current' : ''}`} />
              {count || 0}
            </button>

            {config.commentsEnabled !== false && (
              <button
                type="button"
                onClick={() => setReplyingTo(replyingTo === comment.id ? null : comment.id)}
                className="inline-flex h-9 items-center gap-1 rounded px-2 text-xs text-fg-muted transition-colors hover:bg-bg-secondary hover:text-primary active:scale-95 md:h-7 md:px-1.5"
              >
                <CornerDownRight className="h-3.5 w-3.5" />
                回复
              </button>
            )}

            {(comment.canEdit || comment.canDelete || viewer.canManage) && (
              <ManageMenu
                comment={comment}
                canManage={viewer.canManage}
                isRoot={!isReply}
                onChange={handleChange}
                onEdit={() => void startEdit()}
                onDelete={() => void handleDelete()}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CommentList({
  comments,
  config,
  viewer,
  postId,
  pageId,
  targetKey,
  onRefresh,
}: {
  comments: CommentView[];
  config: PublicCommentConfig;
  viewer: { loggedIn: boolean; canManage: boolean };
  postId?: string;
  pageId?: string;
  targetKey?: string;
  onRefresh: () => void;
}) {
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [upvoted, setUpvoted] = useState<Set<string>>(new Set());
  const [extraReplies, setExtraReplies] = useState<Record<string, { list: CommentView[]; page: number; hasMore: boolean }>>({});
  const [loadingReplies, setLoadingReplies] = useState<string | null>(null);

  useEffect(() => {
    setUpvoted(new Set(readUpvoted()));
  }, []);

  function toggleUpvoted(id: string, liked: boolean) {
    setUpvoted((prev) => {
      const next = new Set(prev);
      if (liked) next.add(id);
      else next.delete(id);
      try {
        localStorage.setItem(UPVOTED_KEY, JSON.stringify([...next]));
      } catch { /* 忽略存储不可用 */ }
      return next;
    });
  }

  async function loadMoreReplies(rootId: string) {
    if (loadingReplies) return;
    setLoadingReplies(rootId);
    try {
      const current = extraReplies[rootId] || { list: [], page: 0, hasMore: true };
      const nextPage = current.page + 1;
      const res = await fetch(`/api/comments/${rootId}/replies?page=${nextPage}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) return;
      const alreadyShown = new Set([
        ...(comments.find((c) => c.id === rootId)?.replies || []).map((r) => r.id),
        ...current.list.map((r) => r.id),
      ]);
      const merged = [...current.list];
      const added: CommentView[] = [];
      for (const item of data.list as CommentView[]) {
        if (!merged.some((r) => r.id === item.id)) merged.push(item);
        if (!alreadyShown.has(item.id)) added.push(item);
      }
      setExtraReplies((prev) => ({
        ...prev,
        [rootId]: {
          list: merged,
          page: nextPage,
          hasMore: nextPage < (data.totalPages || 1),
        },
      }));
      // 新回复可能在折叠区域下方，滚到第一条新回复让用户看到反馈
      const firstNew = added[0];
      if (firstNew) {
        requestAnimationFrame(() => {
          document
            .getElementById(`comment-${firstNew.id}`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      }
    } finally {
      setLoadingReplies(null);
    }
  }

  if (comments.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line p-8 text-center text-sm text-fg-muted anim-fade-in">
        还没有评论 来抢沙发
      </div>
    );
  }

  return (
    <div className="space-y-6 stagger">
      {comments.map((comment) => {
        const extra = extraReplies[comment.id];
        const replies = [...comment.replies];
        for (const item of extra?.list || []) {
          if (!replies.some((r) => r.id === item.id)) replies.push(item);
        }
        const hasMore = extra ? extra.hasMore : comment.hasMoreReplies;

        return (
          <div key={comment.id}>
            <CommentItem
              comment={comment}
              rootId={comment.id}
              config={config}
              viewer={viewer}
              replyingTo={replyingTo}
              setReplyingTo={setReplyingTo}
              onRefresh={onRefresh}
              upvoted={upvoted}
              onUpvote={toggleUpvoted}
            />
            <ReplyAnchor
              targetId={comment.id}
              rootId={comment.id}
              replyingTo={replyingTo}
              postId={postId}
              pageId={pageId}
              targetKey={targetKey}
              config={config}
              viewer={viewer}
              onDone={() => {
                setReplyingTo(null);
                onRefresh();
              }}
              onCancel={() => setReplyingTo(null)}
            />

            {replies.length > 0 && (
              <div className="mt-4 ml-6 space-y-4 border-l-2 border-line pl-3 md:ml-11 md:pl-4">
                {replies.map((reply) => (
                  <div key={reply.id}>
                    <CommentItem
                      comment={reply}
                      isReply
                      rootId={comment.id}
                      config={config}
                      viewer={viewer}
                      replyingTo={replyingTo}
                      setReplyingTo={setReplyingTo}
                      onRefresh={onRefresh}
                      upvoted={upvoted}
                      onUpvote={toggleUpvoted}
                    />
                    <ReplyAnchor
                      targetId={reply.id}
                      rootId={comment.id}
                      replyingTo={replyingTo}
                      postId={postId}
                      pageId={pageId}
                      targetKey={targetKey}
                      config={config}
                      viewer={viewer}
                      onDone={() => {
                        setReplyingTo(null);
                        onRefresh();
                      }}
                      onCancel={() => setReplyingTo(null)}
                    />
                  </div>
                ))}
              </div>
            )}

            {(replies.length === 0 ? comment.replyCount > 0 : hasMore) && (
              <div className="ml-6 mt-2 md:ml-11">
                <button
                  type="button"
                  onClick={() => void loadMoreReplies(comment.id)}
                  disabled={loadingReplies === comment.id}
                  className="inline-flex h-9 items-center gap-1 rounded px-2 text-xs text-primary transition-all hover:bg-primary/5 active:scale-95 disabled:opacity-60 md:h-7 md:px-2"
                >
                  {loadingReplies === comment.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  {replies.length === 0 ? `查看 ${comment.replyCount} 条回复` : '加载更多回复'}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// 回复表单：挂到被点击的那条评论下方，提交时仍归到根评论
function ReplyAnchor({
  targetId,
  rootId,
  replyingTo,
  postId,
  pageId,
  targetKey,
  config,
  viewer,
  onDone,
  onCancel,
}: {
  targetId: string;
  rootId: string;
  replyingTo: string | null;
  postId?: string;
  pageId?: string;
  targetKey?: string;
  config: PublicCommentConfig;
  viewer: { loggedIn: boolean; canManage: boolean };
  onDone: () => void;
  onCancel: () => void;
}) {
  if (replyingTo !== targetId || config.commentsEnabled === false) return null;
  return (
    <ReplyFormBox
      rootId={rootId}
      postId={postId}
      pageId={pageId}
      targetKey={targetKey}
      config={config}
      viewer={viewer}
      onDone={onDone}
      onCancel={onCancel}
    />
  );
}

function ReplyFormBox({
  rootId,
  postId,
  pageId,
  targetKey,
  config,
  viewer,
  onDone,
  onCancel,
}: {
  rootId: string;
  postId?: string;
  pageId?: string;
  targetKey?: string;
  config: PublicCommentConfig;
  viewer: { loggedIn: boolean; canManage: boolean };
  onDone: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // 表单可能出现在折叠区域边缘，滚到视野内给出反馈
    requestAnimationFrame(() => {
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  return (
    <div ref={ref} className="ml-6 mt-3 md:ml-11">
      <CommentForm
        postId={postId}
        pageId={pageId}
        targetKey={targetKey}
        parentId={rootId}
        config={config}
        viewer={viewer}
        compact
        onSubmitted={onDone}
        onCancel={onCancel}
      />
    </div>
  );
}
