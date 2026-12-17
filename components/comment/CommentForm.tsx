// components/comment/CommentForm.tsx — 评论表单：登录/匿名、富文本编辑、验证码、草稿
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bell,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { CommentFieldDef } from '@/lib/plugin/types';
import type { PublicCommentConfig } from '@/lib/comment/types';
import { escapeHtml } from '@/lib/comment/text';
import CommentEditor from './CommentEditor';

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

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
};

function getTurnstile(): TurnstileApi | undefined {
  return (window as unknown as { turnstile?: TurnstileApi }).turnstile;
}

async function loadTurnstileScript(): Promise<TurnstileApi | undefined> {
  if (getTurnstile()) return getTurnstile();
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-rn-turnstile]');
    if (existing) {
      const timer = window.setInterval(() => {
        if (getTurnstile()) {
          window.clearInterval(timer);
          resolve();
        }
      }, 200);
      window.setTimeout(() => {
        window.clearInterval(timer);
        resolve();
      }, 8000);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.dataset.rnTurnstile = '1';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('turnstile load failed'));
    document.head.appendChild(script);
  });
  return getTurnstile();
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
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [successLeaving, setSuccessLeaving] = useState(false);

  const [captchaSvg, setCaptchaSvg] = useState('');
  const [captchaCode, setCaptchaCode] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [captchaError, setCaptchaError] = useState('');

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

  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileIdRef = useRef<string>('');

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
      const hasDraft = Boolean(contentText.trim()) || /<img\b/i.test(content);
      if (hasDraft) {
        localStorage.setItem(draftKey, JSON.stringify({ v: 2, format: 'html', content, text: contentText }));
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

  const loadCaptcha = useCallback(async () => {
    if (!captcha.required || captcha.type === 'TURNSTILE') return;
    try {
      const res = await fetch('/api/comments/captcha', { cache: 'no-store' });
      const data = await res.json();
      if (data?.svg) {
        setCaptchaSvg(data.svg);
        setCaptchaCode('');
        setCaptchaError('');
      } else if (data?.required === false) {
        setCaptchaSvg('');
      }
    } catch {
      setCaptchaError('验证码加载失败 请点击重试');
    }
  }, [captcha.required, captcha.type]);

  useEffect(() => {
    void loadCaptcha();
  }, [loadCaptcha]);

  // Cloudflare Turnstile 显式渲染
  useEffect(() => {
    if (!captcha.required || captcha.type !== 'TURNSTILE' || !captcha.turnstileSiteKey) return;
    let disposed = false;
    void (async () => {
      try {
        const api = await loadTurnstileScript();
        if (!api || disposed || !turnstileRef.current) return;
        if (turnstileIdRef.current) {
          try { api.remove(turnstileIdRef.current); } catch { /* 已移除 */ }
        }
        turnstileIdRef.current = api.render(turnstileRef.current, {
          sitekey: captcha.turnstileSiteKey,
          theme: 'light',
          callback: (token: string) => setTurnstileToken(token),
          'expired-callback': () => setTurnstileToken(''),
          'error-callback': () => setTurnstileToken(''),
        });
      } catch {
        setCaptchaError('人机验证加载失败 请刷新页面重试');
      }
    })();
    return () => {
      disposed = true;
      const api = getTurnstile();
      if (api && turnstileIdRef.current) {
        try { api.remove(turnstileIdRef.current); } catch { /* 已移除 */ }
        turnstileIdRef.current = '';
      }
    };
  }, [captcha.required, captcha.type, captcha.turnstileSiteKey]);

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
      if (captcha.type === 'TURNSTILE') {
        if (!turnstileToken) return setError('请完成人机验证');
      } else if (!captchaCode.trim()) {
        return setError('请填写验证码');
      }
    }

    setLoading(true);
    setError('');
    setSuccess('');
    try {
      const payload: Record<string, unknown> = {
        content,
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
        if (captcha.type === 'TURNSTILE') payload.captchaToken = turnstileToken;
        else payload.captchaCode = captchaCode;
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
        setCaptchaCode('');
        setTurnstileToken('');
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
        if (captcha.type === 'TURNSTILE') {
          const api = getTurnstile();
          if (api && turnstileIdRef.current) api.reset(turnstileIdRef.current);
        } else {
          void loadCaptcha();
        }
        onSubmitted?.(Boolean(data?.pending));
      } else if (res.status === 401) {
        setError('登录状态已失效 请重新登录');
      } else {
        setError(data?.error || '提交失败 请稍后再试');
        if (captcha.required && captcha.type !== 'TURNSTILE') void loadCaptcha();
      }
    } catch {
      setError('网络异常 请稍后再试');
    } finally {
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

      {/* 验证码 */}
      {captcha.required && (
        <div className="mt-3">
          {captcha.type === 'TURNSTILE' ? (
            <div>
              <div ref={turnstileRef} />
              {!captcha.turnstileSiteKey && (
                <p className="text-xs text-amber-600">站点未配置 Turnstile Site Key</p>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadCaptcha()}
                className="group relative h-11 shrink-0 overflow-hidden rounded border border-line transition-transform active:scale-95"
                title="点击刷新验证码"
              >
                {captchaSvg ? (
                  <img src={captchaSvg} alt="验证码" className="h-full w-[140px] object-cover" />
                ) : (
                  <span className="flex h-full w-[140px] items-center justify-center text-xs text-fg-muted">
                    加载中
                  </span>
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                  <RefreshCw className="h-4 w-4 text-white" />
                </span>
              </button>
              <div className="relative flex-1 sm:max-w-[220px]">
                <ShieldCheck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
                <input
                  value={captchaCode}
                  onChange={(e) => setCaptchaCode(e.target.value)}
                  placeholder="输入验证码"
                  maxLength={20}
                  className={`${FIELD_CLS} pl-9`}
                />
              </div>
            </div>
          )}
          {captchaError && <p className="mt-1 text-xs text-red-500">{captchaError}</p>}
        </div>
      )}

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
            {loading ? '提交中' : '发表评论'}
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
