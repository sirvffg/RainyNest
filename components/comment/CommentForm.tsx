// components/comment/CommentForm.tsx — 评论表单：登录/匿名、富文本编辑、验证码、草稿
'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bell,
  Loader2,
  Lock,
  LogIn,
  Send,
  X,
} from 'lucide-react';
import type { CommentFieldDef } from '@/lib/plugin/types';
import type { PublicCommentConfig } from '@/lib/comment/types';
import { escapeHtml } from '@/lib/comment/text';
import CaptchaField, { type CaptchaPayload } from '@/components/shared/CaptchaField';
import CommentEditor, { type CommentEditorHandle } from './CommentEditor';

// 待上传图片只存在于本地 blob 预览，草稿里必须剔除，否则刷新后是死链
const PENDING_IMG_RE = /<img[^>]+src="blob:[^"]*"[^>]*>/gi;

function stripPendingImages(html: string): string {
  return html.replace(PENDING_IMG_RE, '');
}

const FIELD_CLS =
  'w-full rounded border border-line bg-bg px-3 py-2.5 text-sm outline-none transition-all duration-200 placeholder:text-fg-muted/60 focus:border-primary focus:ring-2 focus:ring-primary/20 md:py-2';

function initExtra(fields: CommentFieldDef[]): Record<string, string> {
  const init: Record<string, string> = {};
  for (const f of fields) init[f.key] = f.defaultValue ?? '';
  return init;
}

function readGuest(): { name: string; email: string; website: string } {
  try {
    const raw = JSON.parse(localStorage.getItem('rn-comment-guest') || '{}');
    return {
      name: typeof raw.name === 'string' ? raw.name : '',
      email: typeof raw.email === 'string' ? raw.email : '',
      website: typeof raw.website === 'string' ? raw.website : '',
    };
  } catch {
    return { name: '', email: '', website: '' };
  }
}

export default function CommentForm({
  postId,
  pageId,
  targetKey,
  parentId,
  fields = [],
  config,
  viewer,
  compact = false,
  onSubmitted,
  onCancel,
}: {
  postId?: string;
  pageId?: string;
  /** 非文章/页面的评论挂载点（见 lib/comment/targets.ts），如 links */
  targetKey?: string;
  parentId?: string;
  fields?: CommentFieldDef[];
  config: PublicCommentConfig;
  viewer: { loggedIn: boolean; name?: string | null; canManage: boolean };
  compact?: boolean;
  onSubmitted?: (pending: boolean) => void;
  onCancel?: () => void;
}) {
  const pathname = usePathname();
  const draftTarget = postId
    ? `post:${postId}`
    : targetKey
      ? `target:${targetKey}`
      : `page:${pageId}`;
  const draftKey = `rn-comment-draft:${draftTarget}${parentId ? `:${parentId}` : ''}`;

  const [content, setContent] = useState('');
  const [contentText, setContentText] = useState('');
  const [guest, setGuest] = useState({ name: '', email: '', website: '' });
  const [extra, setExtra] = useState<Record<string, string>>(() => initExtra(fields));
  const [hidden, setHidden] = useState(false);
  const [allowNotification, setAllowNotification] = useState(true);
  const [loading, setLoading] = useState(false);
  // 点击发表后批量上传待插入图片的进度（null 表示未在上传）
  const [imgUpload, setImgUpload] = useState<number | null>(null);
  const editorRef = useRef<CommentEditorHandle | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [successLeaving, setSuccessLeaving] = useState(false);

  // 人机验证统一走共享组件：payload 里带图形验证码或 Turnstile token
  const [captchaPayload, setCaptchaPayload] = useState<CaptchaPayload>({});
  const [captchaResetKey, setCaptchaResetKey] = useState(0);

  // 成功提示 4 秒后淡出，避免一直停留在页面上
  useEffect(() => {
    if (!success) return;
    setSuccessLeaving(false);
    const hide = setTimeout(() => setSuccessLeaving(true), 4000);
    const clear = setTimeout(() => {
      setSuccess('');
      setSuccessLeaving(false);
    }, 4300);
    return () => {
      clearTimeout(hide);
      clearTimeout(clear);
    };
  }, [success]);

  const captcha = config.captcha;
  const hasContent = Boolean(contentText.trim()) || /<img\b/i.test(content);

  // 草稿与访客身份恢复
  useEffect(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        try {
          const draft = JSON.parse(raw) as { content?: unknown; text?: unknown };
          if (draft && typeof draft.content === 'string') {
            setContent(draft.content);
            setContentText(typeof draft.text === 'string' ? draft.text : '');
          }
        } catch {
          // 旧版 Markdown 草稿：按纯文本段落回填
          setContent(`<p>${escapeHtml(raw)}</p>`);
          setContentText(raw);
        }
      }
    } catch { /* 忽略存储不可用 */ }
    if (!viewer.loggedIn) setGuest(readGuest());
  }, [draftKey, viewer.loggedIn]);

  // 草稿保存 + 离开提醒
  useEffect(() => {
    try {
      const draftContent = stripPendingImages(content);
      const hasDraft = Boolean(contentText.trim()) || /<img\b/i.test(draftContent);
      if (hasDraft) {
        localStorage.setItem(
          draftKey,
          JSON.stringify({ v: 2, format: 'html', content: draftContent, text: contentText })
        );
      } else {
        localStorage.removeItem(draftKey);
      }
    } catch { /* 忽略存储不可用 */ }
  }, [content, contentText, draftKey]);

  useEffect(() => {
    if (!hasContent) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasContent]);

  // 人机验证由共享组件 CaptchaField 负责签发 / 刷新 / Turnstile 渲染
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    const text = contentText.trim();
    const hasImage = /<img\b/i.test(content);
    if (!text && !hasImage) {
      setError('请填写评论内容');
      return;
    }
    if (text.length > 5000) {
      setError('评论内容不能超过 5000 字');
      return;
    }
    for (const field of fields) {
      if (field.required && !String(extra[field.key] ?? '').trim()) {
        setError(`请填写「${field.label}」`);
        return;
      }
    }
    if (!viewer.loggedIn) {
      if (!guest.name.trim()) return setError('请填写昵称');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(guest.email.trim())) {
        return setError('请填写有效的邮箱');
      }
    }
    if (captcha.required) {
      if (!captchaPayload.code?.trim() && !captchaPayload.turnstileToken) {
        return setError('请完成人机验证');
      }
    }

    setLoading(true);
    setError('');
    setSuccess('');
    try {
      // 点击发表后才上传待插入的图片；失败则中止提交，正文与预览保持不变
      const finalContent = (await editorRef.current?.flushPendingUploads()) ?? content;
      if (/src="blob:/i.test(finalContent)) {
        throw new Error('图片上传未完成，请重试');
      }
      const payload: Record<string, unknown> = {
        content: finalContent,
        format: 'html',
        hidden: config.enablePrivate ? hidden : false,
        ...(config.allowNotificationToggle ? { allowNotification } : {}),
      };
      if (postId) payload.postId = postId;
      if (pageId) payload.pageId = pageId;
      if (targetKey) payload.targetKey = targetKey;
      if (parentId) payload.parentId = parentId;
      if (fields.length > 0) payload.extra = extra;
      if (!viewer.loggedIn) {
        payload.guestName = guest.name.trim();
        payload.guestEmail = guest.email.trim();
        payload.guestWebsite = guest.website.trim();
      }
      if (captcha.required) {
        if (captcha.type === 'TURNSTILE') payload.captchaToken = captchaPayload.turnstileToken;
        else payload.captchaCode = captchaPayload.code;
      }

      const res = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 201) {
        setContent('');
        setContentText('');
        setExtra(initExtra(fields));
        setHidden(false);
        setCaptchaPayload({});
        setCaptchaResetKey((k) => k + 1);
        try {
          localStorage.removeItem(draftKey);
          if (!viewer.loggedIn) {
            localStorage.setItem(
              'rn-comment-guest',
              JSON.stringify({ name: guest.name, email: guest.email, website: guest.website })
            );
          }
        } catch { /* 忽略存储不可用 */ }
        setSuccess(data?.pending ? '评论已提交 审核通过后展示' : '评论发表成功');
        onSubmitted?.(Boolean(data?.pending));
      } else if (res.status === 401) {
        setError('登录状态已失效 请重新登录');
      } else {
        setError(data?.error || '提交失败 请稍后再试');
        // 验证码类失败或 Turnstile token 已被消费时刷新，其它错误保留服务端未消费的验证码
        const captchaFailed = /验证码|人机验证/.test(data?.error || '');
        if (captcha.required && (captchaFailed || captcha.type === 'TURNSTILE')) {
          setCaptchaPayload({});
          setCaptchaResetKey((k) => k + 1);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setError(
        message && !/Failed to fetch|NetworkError|Load failed/i.test(message)
          ? message
          : '网络异常 请稍后再试'
      );
    } finally {
      setImgUpload(null);
      setLoading(false);
    }
  }

  if (!viewer.loggedIn && !config.allowAnonymous) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line px-6 py-8 text-center anim-fade-in">
        <LogIn className="h-6 w-6 text-fg-muted" />
        <p className="text-sm text-fg-muted">登录后可评论</p>
        <Link
          href={`/signin?redirect=${encodeURIComponent(pathname || '/')}`}
          className="inline-flex items-center gap-2 rounded bg-primary px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover hover:shadow-md active:scale-95"
        >
          <LogIn className="h-4 w-4" />
          去登录
        </Link>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={`rounded-lg border border-line bg-bg p-4 transition-shadow duration-300 focus-within:shadow-md anim-fade-in ${
        compact ? 'mt-3' : ''
      }`}
    >
      {compact && (
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs text-fg-muted">
            {parentId ? '回复该评论' : '写评论'}
          </span>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg"
              aria-label="取消回复"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* 匿名身份 */}
      {!viewer.loggedIn && (
        <div className="mb-3 grid gap-2 sm:grid-cols-3">
          <input
            value={guest.name}
            onChange={(e) => setGuest((v) => ({ ...v, name: e.target.value }))}
            placeholder="昵称"
            maxLength={40}
            required
            className={FIELD_CLS}
          />
          <input
            value={guest.email}
            onChange={(e) => setGuest((v) => ({ ...v, email: e.target.value }))}
            placeholder="邮箱（不会公开）"
            type="email"
            maxLength={160}
            required
            className={FIELD_CLS}
          />
          <input
            value={guest.website}
            onChange={(e) => setGuest((v) => ({ ...v, website: e.target.value }))}
            placeholder="网站（可选）"
            className={FIELD_CLS}
          />
        </div>
      )}

      {/* 富文本编辑器 */}
      <CommentEditor
        ref={editorRef}
        value={content}
        onChange={(html, text) => {
          setContent(html);
          setContentText(text);
        }}
        placeholder={config.placeholder || '写下你的评论...'}
        maxLength={5000}
        minHeight={compact ? 90 : 140}
        canUpload={config.canUpload}
        uploadMaxSize={config.uploadMaxSize}
        enableEmoji={config.enableEmoji}
        onError={setError}
        onUploadProgress={setImgUpload}
      />

      {/* 插件扩展字段 */}
      {fields.length > 0 && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {fields.map((field) => (
            <label key={field.key} className="block">
              <span className="mb-1 block text-xs text-fg-muted">
                {field.label}
                {field.required && <span className="ml-0.5 text-red-500">*</span>}
              </span>
              {field.type === 'textarea' ? (
                <textarea
                  value={extra[field.key] ?? ''}
                  onChange={(e) => setExtra((v) => ({ ...v, [field.key]: e.target.value }))}
                  placeholder={field.placeholder}
                  rows={2}
                  className={`${FIELD_CLS} resize-y`}
                />
              ) : field.type === 'select' ? (
                <select
                  value={extra[field.key] ?? ''}
                  onChange={(e) => setExtra((v) => ({ ...v, [field.key]: e.target.value }))}
                  className={`${FIELD_CLS} cursor-pointer`}
                >
                  <option value="">请选择</option>
                  {(field.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={field.type === 'number' ? 'number' : field.type === 'email' ? 'email' : field.type === 'url' ? 'url' : 'text'}
                  value={extra[field.key] ?? ''}
                  onChange={(e) => setExtra((v) => ({ ...v, [field.key]: e.target.value }))}
                  placeholder={field.placeholder}
                  className={FIELD_CLS}
                />
              )}
            </label>
          ))}
        </div>
      )}

      {/* 验证码：评论按角色决定是否必填，由接口返回 required，组件自身在不需要时隐藏 */}
      <div className="mt-3">
        <CaptchaField
          endpoint="/api/comments/captcha"
          scene="comment"
          resetKey={captchaResetKey}
          onChange={setCaptchaPayload}
        />
      </div>

      {/* 选项与提交 */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {config.enablePrivate && (
          <label className="inline-flex min-h-11 cursor-pointer select-none items-center gap-1.5 text-xs text-fg-muted transition-colors hover:text-fg md:min-h-0">
            <input
              type="checkbox"
              checked={hidden}
              onChange={(e) => setHidden(e.target.checked)}
              className="h-4 w-4 accent-[var(--primary)] md:h-3.5 md:w-3.5"
            />
            <Lock className="h-3.5 w-3.5" />
            私密评论
          </label>
        )}
        {config.allowNotificationToggle && (
          <label className="inline-flex min-h-11 cursor-pointer select-none items-center gap-1.5 text-xs text-fg-muted transition-colors hover:text-fg md:min-h-0">
            <input
              type="checkbox"
              checked={allowNotification}
              onChange={(e) => setAllowNotification(e.target.checked)}
              className="h-4 w-4 accent-[var(--primary)] md:h-3.5 md:w-3.5"
            />
            <Bell className="h-3.5 w-3.5" />
            接收回复通知
          </label>
        )}

        <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
          <p className={`text-xs ${contentText.length > 5000 ? 'text-red-500' : 'text-fg-muted'}`}>
            {contentText.length} / 5000
          </p>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded border border-line px-3 py-2.5 text-sm text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 md:py-2"
            >
              取消
            </button>
          )}
          <button
            type="submit"
            disabled={loading || !hasContent || contentText.length > 5000}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded bg-primary px-5 py-2.5 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover hover:shadow-md active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:shadow-none md:min-h-0 md:px-4 md:py-2"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {loading ? (imgUpload !== null ? `上传图片 ${imgUpload}%` : '提交中') : '发表评论'}
          </button>
        </div>
      </div>

      {error && <p className="mt-2 text-xs text-red-500 anim-fade-in">{error}</p>}
      {success && (
        <p className={`mt-2 text-xs text-emerald-600 ${successLeaving ? 'anim-fade-out' : 'anim-fade-in'}`}>{success}</p>
      )}
    </form>
  );
}
