// components/admin/PageEditor.tsx — 独立页面编辑器（新建/编辑共用）

'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Inbox, Loader2, Save, Settings2, X } from 'lucide-react';
import { api, slugify } from '@/components/admin/utils';
import MomarkEditor from '@/components/admin/MomarkEditor';

// 代码编辑器仅 HTML 模式使用 按需加载避免拖慢 Markdown 页面
const HtmlCodeEditor = dynamic(() => import('@/components/admin/HtmlCodeEditor'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-xs text-fg-muted">编辑器加载中</div>,
});

export interface PageEditorInitial {
  title: string;
  slug: string;
  summary: string;
  content: string;
  status: string;
  contentFormat?: string;
  allowComment?: boolean;
}

const INPUT_CLS =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-blue-500/20';

// 切到 HTML 模式且正文为空时填充的示例代码
const HTML_STARTER = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    body{margin:0;padding:48px 24px;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;color:#0f172a;background:#fff;}
    h1{margin:0 0 10px;font-size:30px;letter-spacing:-.02em;}
    p{color:#64748b;line-height:1.8;margin:0 0 20px;}
    button{padding:10px 18px;border:1px solid #3b82f6;border-radius:10px;background:#3b82f6;color:#fff;font-size:14px;cursor:pointer;transition:transform .2s ease,box-shadow .2s ease;}
    button:hover{transform:translateY(-1px);box-shadow:0 8px 20px -8px rgba(59,130,246,.6);}
    button:active{transform:scale(.96);}
    #out{margin-top:16px;font-size:14px;color:#2563eb;}
  </style>
</head>
<body>
  <h1>你好 RainyNest</h1>
  <p>这是 HTML 页面的起点 可以直接修改 也可以在沙箱里调用站内接口</p>

  <button id="load">加载文章总数</button>
  <p id="out"></p>

  <script>
    document.getElementById('load').addEventListener('click', async function () {
      this.disabled = true;
      this.textContent = '加载中...';
      try {
        const res = await fetch('/api/posts?size=1');
        const data = await res.json();
        document.getElementById('out').textContent = '站点当前共有 ' + data.total + ' 篇文章';
      } catch (err) {
        document.getElementById('out').textContent = '加载失败 ' + err.message;
      } finally {
        this.disabled = false;
        this.textContent = '加载文章总数';
      }
    });
  <\/script>
</body>
</html>
`;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-fg-muted">{label}</label>
      {children}
    </div>
  );
}

// 粗略识别正文内容类型 用于切换页面模式时给出提示
function detectContentKind(text: string): 'html' | 'markdown' | 'plain' | 'empty' {
  const t = text.trim();
  if (!t) return 'empty';
  const tagHits = (
    t.match(
      /<\/?(div|section|article|header|footer|main|p|span|style|script|html|head|body|h[1-6]|ul|ol|li|a|img|iframe|button|table|svg)\b/gi
    ) || []
  ).length;
  if (/<!doctype|^<!--|<html[\s>]/i.test(t) || tagHits >= 2) return 'html';
  const mdBlocks = (t.match(/^(#{1,6}\s|>\s|[-*+]\s|\d+\.\s|```)/gm) || []).length;
  if (mdBlocks >= 1 || /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\n]+\)|`[^`\n]+`/.test(t)) return 'markdown';
  return 'plain';
}

export default function PageEditor({
  mode,
  pageId,
  initial,
  basePath = '/console',
}: {
  mode: 'create' | 'edit';
  pageId?: string;
  initial?: PageEditorInitial | null;
  /** 列表与返回链接的基础路径：后台 /console，个人中心 /uc */
  basePath?: string;
}) {
  const router = useRouter();
  const notFound = mode === 'edit' && !initial;

  const [title, setTitle] = useState(initial?.title ?? '');
  const [slug, setSlug] = useState(initial?.slug ?? '');
  const [summary, setSummary] = useState(initial?.summary ?? '');
  const [content, setContent] = useState(initial?.content ?? '');
  const [status, setStatus] = useState(initial?.status ?? 'PUBLISHED');
  const [contentFormat, setContentFormat] = useState<'markdown' | 'html'>(
    initial?.contentFormat === 'html' ? 'html' : 'markdown'
  );
  const [allowComment, setAllowComment] = useState(initial?.allowComment ?? false);
  const [slugTouched, setSlugTouched] = useState(mode === 'edit');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [modeHint, setModeHint] = useState<{ revertTo: 'markdown' | 'html'; message: string } | null>(null);
  const slugRef = useRef(slugTouched);
  slugRef.current = slugTouched;

  // 顶部操作按钮渲染到控制台 header 右侧
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);

  // 设置抽屉
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsClosing, setSettingsClosing] = useState(false);
  const settingsTimer = useRef<number | null>(null);

  function closeSettings() {
    if (settingsClosing) return;
    setSettingsClosing(true);
    settingsTimer.current = window.setTimeout(() => {
      setSettingsOpen(false);
      setSettingsClosing(false);
    }, 180);
  }

  // 切换 Markdown / HTML 时识别正文类型 不匹配则提示并支持一键切回
  function switchFormat(next: 'markdown' | 'html', silent = false) {
    if (next === contentFormat) return;
    setContentFormat(next);
    if (silent) {
      setModeHint(null);
      return;
    }
    const kind = detectContentKind(content);
    if (kind === 'empty') {
      // 正文为空时切入 HTML 模式 自动填充示例代码
      if (next === 'html') setContent(HTML_STARTER);
      setModeHint(null);
      return;
    }
    if (kind === 'markdown' && next === 'html') {
      setModeHint({
        revertTo: 'markdown',
        message: '检测到正文是 Markdown 语法 切成 HTML 后前台会按源码原样输出 建议保持 Markdown 模式',
      });
    } else if (kind === 'html' && next === 'markdown') {
      setModeHint({
        revertTo: 'html',
        message: '检测到正文包含 HTML 代码 切成 Markdown 后会以文本形式显示 建议保持 HTML 模式',
      });
    } else {
      setModeHint(null);
    }
  }

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSettings();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  useEffect(
    () => () => {
      if (settingsTimer.current) window.clearTimeout(settingsTimer.current);
    },
    []
  );

  useEffect(() => {
    if (!slugTouched) setSlug(slugify(title));
  }, [title, slugTouched]);

  async function handleSave() {
    if (saving) return;
    if (!title.trim()) {
      setError('请输入页面标题');
      return;
    }
    setSaving(true);
    setError('');
    const body = {
      title: title.trim(),
      slug: slug.trim() || slugify(title),
      summary: summary.trim(),
      content,
      status,
      contentFormat,
      allowComment,
    };
    try {
      if (mode === 'create') {
        await api('/api/pages', { method: 'POST', body: JSON.stringify(body) });
      } else {
        await api(`/api/pages/${pageId}`, { method: 'PUT', body: JSON.stringify(body) });
      }
      router.push(`${basePath}/pages`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败 请重试');
      setSaving(false);
    }
  }

  if (notFound) {
    return (
      <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-12 text-center">
        <Inbox className="mx-auto h-10 w-10 text-slate-300" strokeWidth={1.5} />
        <p className="mt-3 text-sm text-fg-muted">页面不存在或加载失败</p>
        <Link
          href={`${basePath}/pages`}
          className="liquid-btn liquid-btn-sm mt-4 inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="h-4 w-4" />
          返回页面列表
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {headerSlot &&
        createPortal(
          <div className="flex items-center gap-2">
            <Link
              href={`${basePath}/pages`}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-line px-3 text-sm leading-none text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">返回列表</span>
            </Link>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-line px-3 text-sm leading-none transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
            >
              <Settings2 className="h-4 w-4" />
              <span className="hidden sm:inline">设置</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span className="hidden sm:inline">{saving ? '保存中' : '保存页面'}</span>
            </button>
          </div>,
          headerSlot
        )}

      {error && (
        <div className="anim-fade-in shrink-0 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-600">
          {error}
        </div>
      )}

      <div className="anim-fade-in-up flex min-h-0 min-w-0 flex-1 flex-col">
        {contentFormat === 'markdown' ? (
          <MomarkEditor value={content} onChange={setContent} onSave={handleSave} fill />
        ) : (
          <HtmlCodeEditor value={content} onChange={setContent} />
        )}
      </div>

      {settingsOpen &&
        createPortal(
          <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="页面设置">
          <div
            className={`absolute inset-0 bg-black/30 ${settingsClosing ? 'anim-fade-out' : 'anim-fade-in'}`}
            onClick={closeSettings}
          />
          <div
            className={`absolute right-0 top-0 flex h-full w-[400px] max-w-[92vw] flex-col border-l border-line bg-bg shadow-2xl ${
              settingsClosing ? 'anim-slide-out-right' : 'anim-slide-in-right'
            }`}
          >
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
              <span className="text-sm font-semibold">页面设置</span>
              <button
                type="button"
                onClick={closeSettings}
                aria-label="关闭设置"
                className="inline-flex h-8 w-8 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              <section className="space-y-4 rounded-lg border border-line bg-bg p-4">
                <Field label="标题">
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="输入页面标题"
                    className={`${INPUT_CLS} text-base font-semibold`}
                  />
                </Field>
                <Field label="别名 slug">
                  <input
                    value={slug}
                    onChange={(e) => {
                      setSlug(e.target.value);
                      setSlugTouched(true);
                    }}
                    placeholder="自动根据标题生成"
                    className={`${INPUT_CLS} font-mono`}
                  />
                </Field>
                <Field label="摘要">
                  <textarea
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    rows={3}
                    placeholder="页面的简要说明 可选"
                    className={`${INPUT_CLS} resize-y`}
                  />
                </Field>
              </section>

              <section className="space-y-3 rounded-lg border border-line bg-bg p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-fg-muted">页面模式</span>
                  <div className="flex rounded border border-line p-0.5">
                    {(['markdown', 'html'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => switchFormat(f)}
                        className={`rounded px-3 py-1 text-xs transition-all duration-200 active:scale-95 ${
                          contentFormat === f ? 'bg-primary text-white' : 'text-fg-muted hover:text-fg'
                        }`}
                      >
                        {f === 'markdown' ? 'Markdown' : 'HTML'}
                      </button>
                    ))}
                  </div>
                </div>
                {modeHint && (
                  <div className="anim-fade-in flex items-start gap-2 rounded border border-line bg-bg-secondary p-2.5 text-xs leading-relaxed text-fg-muted">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <span className="flex-1">{modeHint.message}</span>
                    <button
                      type="button"
                      onClick={() => switchFormat(modeHint.revertTo, true)}
                      className="shrink-0 rounded border border-line px-2 py-0.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                    >
                      切回 {modeHint.revertTo === 'markdown' ? 'Markdown' : 'HTML'}
                    </button>
                    <button
                      type="button"
                      aria-label="关闭提示"
                      onClick={() => setModeHint(null)}
                      className="shrink-0 rounded p-0.5 transition-all duration-200 hover:text-fg active:scale-90"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                {contentFormat === 'html' && (
                  <p className="anim-fade-in text-xs leading-relaxed text-fg-muted">
                    HTML 页面在隔离沙箱中渲染 可写 script 并 fetch 站内接口 样式不影响站点
                  </p>
                )}
              </section>

              <section className="space-y-3 rounded-lg border border-line bg-bg p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-fg-muted">页面底部评论区</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={allowComment}
                    onClick={() => setAllowComment((v) => !v)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 active:scale-95 ${
                      allowComment ? 'bg-primary' : 'bg-line'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-200 ${
                        allowComment ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-fg-muted">
                  开启后在正文下方展示站点评论区 Markdown 与 HTML 页面均生效 访客登录后可评论
                </p>
              </section>

              <section className="space-y-3 rounded-lg border border-line bg-bg p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-fg-muted">发布状态</span>
                  <div className="flex rounded border border-line p-0.5">
                    {(['PUBLISHED', 'DRAFT'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStatus(s)}
                        className={`rounded px-3 py-1 text-xs transition-all duration-200 active:scale-95 ${
                          status === s ? 'bg-primary text-white' : 'text-fg-muted hover:text-fg'
                        }`}
                      >
                        {s === 'PUBLISHED' ? '发布' : '草稿'}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>,
          document.body
        )}
    </div>
  );
}
